import http from "node:http";
import net from "node:net";
import { Transform } from "node:stream";
import type { Socket } from "node:net";

const bridge = `<script data-nexbuildiq-bridge>
(()=>{const send=(level,message)=>{try{parent.postMessage({type:'nexbuildiq:console',level,message:String(message).slice(0,4000)},'*')}catch{}};
for(const level of ['log','warn','error','info']){const original=console[level];console[level]=(...args)=>{send(level,args.map(v=>{try{return typeof v==='string'?v:JSON.stringify(v)}catch{return String(v)}}).join(' '));original.apply(console,args)}}
const pathOf=value=>{try{return new URL(value,location.href).pathname}catch{return String(value).slice(0,500)}};
addEventListener('error',e=>send('error',[e.message,e.filename&&pathOf(e.filename),e.lineno&&('line '+e.lineno)].filter(Boolean).join(' · ')));addEventListener('unhandledrejection',e=>send('error',e.reason?.message||e.reason));
const request=window.fetch;window.fetch=async(...args)=>{const url=args[0] instanceof Request?args[0].url:args[0];try{const response=await request(...args);if(response.status>=400)send('error','HTTP '+response.status+' '+pathOf(response.url||url));return response}catch(error){send('error','Network request failed: '+pathOf(url)+' · '+error.message);throw error}};
const xhr=window.XMLHttpRequest;if(xhr){const open=xhr.prototype.open,sendRequest=xhr.prototype.send;xhr.prototype.open=function(method,url,...rest){Object.assign(this,{__nexbuildiqUrl:String(url)});return open.call(this,method,url,...rest)};xhr.prototype.send=function(...args){const url=this.__nexbuildiqUrl;this.addEventListener('load',()=>{if(this.status>=400)send('error','HTTP '+this.status+' '+pathOf(this.responseURL||url))},{once:true});this.addEventListener('error',()=>send('error','Network request failed: '+pathOf(url)),{once:true});return sendRequest.apply(this,args)}}
let picking=false,selected;
addEventListener('message',event=>{if(event.source!==parent||event.data?.type!=='nexbuildiq:picker-mode')return;picking=event.data.enabled===true;if(!picking&&selected){selected.style.outline='';selected=null}});
document.addEventListener('click',event=>{if(!picking)return;const target=event.target instanceof Element?event.target.closest('body *'):null;if(!target)return;
event.preventDefault();event.stopImmediatePropagation();if(selected)selected.style.outline='';selected=target;selected.style.outline='2px solid #8b5cf6';
const id=selected.id||'',classes=(selected.getAttribute('class')||'').slice(0,240);
parent.postMessage({type:'nexbuildiq:visual-selection',selection:{tag:selected.tagName.toLowerCase(),id:id.slice(0,240),classes,selector:(id?'#'+id:selected.tagName.toLowerCase()).slice(0,300),text:(selected.textContent||'').trim().slice(0,240)}},'*');
},true);
})();
</script>`;

// A separate loopback origin preserves absolute application paths, module
// imports, API routes and WebSockets without exposing the platform API origin.
export async function createRuntimeProxy(targetPort: number) {
  const sockets = new Set<Socket>();
  const allowed = (request: http.IncomingMessage) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? "")) return false;
    if (request.headers["sec-fetch-site"] === "cross-site") return false;
    if (request.headers.origin) {
      try { if (!["127.0.0.1", "localhost"].includes(new URL(request.headers.origin).hostname)) return false; }
      catch { return false; }
    }
    return true;
  };
  const server = http.createServer((request, response) => {
    if (!allowed(request)) {
      response.writeHead(403); response.end("Loopback access only"); return;
    }
    const upstream = http.request({
      hostname: "127.0.0.1", port: targetPort, path: request.url, method: request.method,
      headers: { ...request.headers, host: `127.0.0.1:${targetPort}`, "accept-encoding": "identity" },
    }, (received) => {
      const headers = { ...received.headers };
      delete headers["content-length"];
      // Rebase only same-server redirects. Never turn arbitrary URLs into
      // platform proxy targets.
      if (headers.location?.startsWith(`http://127.0.0.1:${targetPort}/`)) headers.location = headers.location.replace(`:${targetPort}/`, `:${(server.address() as net.AddressInfo).port}/`);
      response.writeHead(received.statusCode ?? 502, headers);
      const html = String(headers["content-type"] ?? "").includes("text/html") && !headers["content-encoding"];
      if (html) {
        let injected = false, buffered = Buffer.alloc(0);
        const prefix = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            if (injected) { this.push(chunk); done(); return; }
            buffered = Buffer.concat([buffered, chunk]);
            const declaration = buffered.toString("utf8").match(/^(\uFEFF?\s*<!doctype[^>]*>)/i)?.[1];
            if (declaration || buffered.length >= 65536 || (buffered.length >= 64 && !/^\uFEFF?\s*<!doctype/i.test(buffered.toString("utf8")))) {
              const offset = declaration ? Buffer.byteLength(declaration) : 0;
              this.push(buffered.subarray(0, offset)); this.push(bridge); this.push(buffered.subarray(offset));
              buffered = Buffer.alloc(0); injected = true;
            }
            done();
          },
          flush(done) { if (buffered.length) { this.push(bridge); this.push(buffered); } done(); },
        });
        prefix.on("error", () => response.destroy());
        received.pipe(prefix).pipe(response);
      } else received.pipe(response);
      received.on("error", () => response.destroy());
    });
    upstream.on("error", () => { if (!response.headersSent) response.writeHead(502); response.end("The application is not responding. Inspect runtime output."); });
    upstream.setTimeout(120_000, () => upstream.destroy());
    request.on("aborted", () => upstream.destroy());
    request.pipe(upstream);
  });
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  server.on("upgrade", (request, socket, head) => {
    if (!allowed(request)) { socket.destroy(); return; }
    const upstream = net.connect(targetPort, "127.0.0.1", () => {
      const headers = { ...request.headers, host: `127.0.0.1:${targetPort}` };
      upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join("\r\n")}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return {
    url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`,
    close() { for (const socket of sockets) socket.destroy(); server.close(); },
  };
}
