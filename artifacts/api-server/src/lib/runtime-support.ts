import fs from "node:fs";
import path from "node:path";
import { dataRoot } from "./local-store";

// Controlled launch helpers are not copied into, or committed with, user source.
const nodeGuard = `
const net=require('node:net');
const initialParent=process.ppid;
const original=net.Server.prototype.listen;
net.Server.prototype.listen=function(...args){
 if(args[0]&&typeof args[0]==='object'&&('port' in args[0])) args[0]={...args[0],port:Number(process.env.PORT),host:'127.0.0.1'};
 else if(typeof args[0]==='number'||(typeof args[0]==='string'&&/^\\d+$/.test(args[0]))){
  args[0]=Number(process.env.PORT);
  if(typeof args[1]==='string') args[1]='127.0.0.1'; else args.splice(1,0,'127.0.0.1');
 }
 return original.apply(this,args);
};
setInterval(()=>{try{process.kill(Number(process.env.NEXBUILD_PARENT_PID),0);process.kill(initialParent,0)}catch{process.exit(1)}},1500).unref();
`;
const staticServer = `
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=fs.realpathSync(process.cwd());
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.txt':'text/plain','.map':'application/json'};
http.createServer((req,res)=>{try{
 const url=new URL(req.url,'http://localhost');let relative=decodeURIComponent(url.pathname);
 if(relative.endsWith('/')) relative+='index.html';
 const segments=relative.split('/').filter(Boolean);
 if(segments.some(s=>s.startsWith('.')||['node_modules','data','package-lock.json','pnpm-lock.yaml'].includes(s))) throw Error('Restricted');
 const target=path.resolve(root,...segments),real=fs.realpathSync(target),type=types[path.extname(real).toLowerCase()];
 if(!real.startsWith(root+path.sep)||!type||!fs.statSync(real).isFile()) throw Error('Restricted');
 res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});fs.createReadStream(real).pipe(res);
 }catch{res.writeHead(404);res.end('File not found');}
}).listen(Number(process.env.PORT),'127.0.0.1',()=>console.log('Static application listening on loopback port '+process.env.PORT));
`;
const pythonLauncher = `
import os,sys,socket,runpy,threading,time
original_bind=socket.socket.bind
def local_bind(self,address):
 if isinstance(address,tuple) and len(address)>=2:
  address=(('::1' if self.family==socket.AF_INET6 else '127.0.0.1'),int(os.environ['PORT']))
 return original_bind(self,address)
socket.socket.bind=local_bind
def watch_parent():
 while True:
  time.sleep(2)
  try: os.kill(int(os.environ['NEXBUILD_PARENT_PID']),0)
  except (OSError,ValueError): os._exit(1)
threading.Thread(target=watch_parent,daemon=True).start()
sys.path.insert(0,os.getcwd())
sys.path.insert(0,os.path.join(os.getcwd(),'.nexbuildiq-python'))
mode=sys.argv.pop(1)
if mode=='file':
 entry=sys.argv[1];sys.argv=sys.argv[1:];runpy.run_path(entry,run_name='__main__')
else:
 module=sys.argv.pop(1);sys.argv[0]=module;runpy.run_module(module,run_name='__main__',alter_sys=True)
`;
export function runtimeSupport() {
  const directory = path.join(dataRoot, "runtime-support");
  fs.mkdirSync(directory, { recursive: true });
  const files = { nodeGuard: "bind-loopback.cjs", staticServer: "static-server.cjs", pythonLauncher: "launch-python.py" };
  for (const [name, source] of [["nodeGuard", nodeGuard], ["staticServer", staticServer], ["pythonLauncher", pythonLauncher]] as const) {
    fs.writeFileSync(path.join(directory, files[name]), source, "utf8");
  }
  return Object.fromEntries(Object.entries(files).map(([name, file]) => [name, path.join(directory, file)])) as Record<keyof typeof files, string>;
}
