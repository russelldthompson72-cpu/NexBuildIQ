import path from "node:path";
import { listFiles } from "./local-store";

export function buildPreview(id: string) {
  const files = listFiles(id);
  const entry = files.find(f => f.path === "index.html");
  const packageFile = files.find(f => f.path === "package.json");
  const usesBundler = packageFile && /"(vite|next|webpack|react-scripts)"/.test(packageFile.content);
  if (!entry || usesBundler || /src=["'][^"']+\.(tsx?|jsx)/i.test(entry.content)) {
    return {
      html: "", supported: false,
      message: "This project needs a development server. Editing, checkpoints and export work here. Export it and follow README.md to run locally. This version previews HTML, CSS and vanilla JavaScript only.",
    };
  }
  const lookup = (reference: string) => {
    const normalized = path.posix.normalize(reference.split(/[?#]/)[0]!.replace(/^\.?\//, ""));
    return files.find(f => f.path === normalized)?.content;
  };
  let html = entry.content.replace(/<link\b[^>]*>/gi, tag => {
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || !/\brel=["']stylesheet["']/i.test(tag)) return tag;
    const css = lookup(href);
    return css === undefined ? tag : `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
  });
  html = html.replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, before: string, src: string, after: string) => {
    const js = lookup(src);
    return js === undefined ? tag : `<script ${before} ${after}>${js.replace(/<\/script/gi, "<\\/script")}</script>`;
  });
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data: blob: https:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
  const diagnostics = `<script>
(()=>{const send=(level,args)=>parent.postMessage({type:'nexbuildiq:console',level,message:args.map(x=>{try{return typeof x==='string'?x:JSON.stringify(x)}catch{return String(x)}}).join(' ')},'*');
['log','warn','error','info'].forEach(level=>{const original=console[level];console[level]=(...args)=>{original.apply(console,args);send(level,args)}});
addEventListener('error',event=>send('error',[event.message+' (line '+event.lineno+')']));
addEventListener('unhandledrejection',event=>send('error',[String(event.reason)]));
})();</script>`;
  html = /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, tag => tag + policy + diagnostics) : policy + diagnostics + html;
  return { html, supported: true, message: "Running your actual HTML, CSS and JavaScript in an isolated browser preview. Network requests, forms and browser storage are restricted for safety." };
}
