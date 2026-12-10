export type StarterFile = { path: string; content: string };
export type Starter = {
  id: string; name: string; description: string; framework: string;
  category: string; color: string; previewable: boolean; files: StarterFile[];
};

const styles = `@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap');
*{box-sizing:border-box}body{margin:0;background:#f7f8fa;color:#182126;font-family:'DM Sans',system-ui,sans-serif}
nav{display:flex;align-items:center;justify-content:space-between;padding:24px 6%;border-bottom:1px solid #e4e7e9}
.brand{font-weight:800;letter-spacing:-1px;font-size:22px}.mark{color:#5865f2}a{color:inherit;text-decoration:none}
nav div{display:flex;gap:26px;align-items:center;font-size:13px}main{max-width:1120px;margin:auto;padding:70px 6%}
.eyebrow{text-transform:uppercase;letter-spacing:2px;font-size:11px;font-weight:700;color:#5865f2}
h1{font-size:clamp(36px,5.5vw,64px);line-height:1.06;letter-spacing:-2.5px;max-width:700px;margin:20px 0}
p{line-height:1.7;color:#65717b;max-width:540px}.primary,button{font:inherit;background:#5865f2;color:white;border:0;padding:13px 20px;border-radius:8px;cursor:pointer;display:inline-block}
.secondary{background:white;color:#182126;border:1px solid #dfe3e8;margin-left:10px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:48px}
.card{background:#fff;border:1px solid #e3e6ec;border-radius:14px;padding:24px}.card h3{font-size:16px}.card p{font-size:13px}
.art{height:150px;border-radius:9px;margin-bottom:22px;display:flex;align-items:center;justify-content:center;background:#e8e9ff;color:#5865f2;font-size:48px}
footer{margin-top:60px;padding-top:24px;border-top:1px solid #e3e6ec;color:#89919b;font-size:12px}
input,textarea{font:inherit;padding:12px;border:1px solid #dfe3e8;border-radius:7px;width:100%;margin:7px 0 15px}
label{font-size:12px}strong.metric{display:block;font-size:36px;letter-spacing:-1px}.badge{background:#eaf6ee;color:#32865d;font-size:11px;padding:5px 9px;border-radius:6px}
@media(max-width:650px){.grid{grid-template-columns:1fr}nav div a:not(:last-child){display:none}main{padding-top:40px}}
`;
const readme = (name: string) => `# ${name}\n\nA functional NexBuildIQ starter. All source is yours to edit.\n\n## Run\nOpen index.html directly, use NexBuildIQ's sandboxed Preview, or run a local static server such as \`python -m http.server 8000\`.\n\nNo build step or paid service is required. The optional web font falls back to your system font offline.\n\nEdit index.html, styles.css and app.js. This is starter content, not production customer data.\n`;
function web(id: string, name: string, description: string, category: string, color: string, brand: string, body: string, script = ""): Starter {
  return {
    id, name, description, category, color, framework: "HTML / CSS / JS", previewable: true,
    files: [
      { path: "index.html", content: `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${brand}</title><link rel="stylesheet" href="styles.css"></head>
<body><nav><a class="brand" href="#">${brand}<span class="mark">.</span></a><div><a href="#work">Explore</a><a href="#contact">Get in touch</a></div></nav>
<main>${body}<footer id="contact">Built with NexBuildIQ · Editable starter project · <a href="mailto:hello@example.com">Contact</a></footer></main><script src="app.js"></script></body></html>` },
      { path: "styles.css", content: styles },
      { path: "app.js", content: script || `// Your application code goes here.\ndocument.querySelectorAll('a[href^="#"]').forEach(link => {\n  link.addEventListener('click', event => {\n    const target = document.querySelector(link.getAttribute('href') === '#' ? 'body' : link.getAttribute('href'));\n    if (target) { event.preventDefault(); target.scrollIntoView({behavior: 'smooth'}); }\n  });\n});\n` },
      { path: "README.md", content: readme(name) },
    ],
  };
}

export const starters: Starter[] = [
  web("business", "Business website", "An independent studio website with responsive service and work sections.", "Website", "#6978f9", "Forma",
    `<span class="eyebrow">Independent digital studio</span><h1>Good ideas deserve<br>a great beginning.</h1><p>We bring thoughtful strategy, intentional design, and clear thinking to brands building something different.</p>
<a class="primary" href="mailto:hello@example.com">Let’s build something ↗</a><a class="primary secondary" href="#work">Explore our work</a>
<div class="grid" id="work"><article class="card"><div class="art">01</div><h3>Built around your brand</h3><p>Distinctive identities with clarity at their core.</p></article><article class="card"><div class="art" style="background:#e5f1e9;color:#538a68">02</div><h3>Designed for real people</h3><p>Digital experiences that are easy to use and hard to forget.</p></article><article class="card"><div class="art" style="background:#f8ece1;color:#b78b5c">03</div><h3>Made to move you forward</h3><p>Thoughtful development from the first idea to launch day.</p></article></div>`),
  web("portfolio", "Creative portfolio", "An editable portfolio with category filters and contact links.", "Website", "#d09e68", "Alex Morgan",
    `<span class="eyebrow">Designer & creative developer</span><h1>Thoughtful design.<br>Meaningful experiences.</h1><p>I turn complex challenges into simple, memorable digital experiences. Currently open to new collaborations.</p>
<button data-filter="all">All projects</button> <button class="secondary" data-filter="web">Web</button> <button class="secondary" data-filter="brand">Brand</button>
<div class="grid" id="work"><article class="card" data-category="web"><div class="art">Aa</div><h3>Editorial platform</h3><p>Web design / Development</p></article><article class="card" data-category="brand"><div class="art" style="background:#f5dfc7;color:#99652b">◎</div><h3>Objects of intention</h3><p>Brand identity / Art direction</p></article><article class="card" data-category="web"><div class="art" style="background:#dce9df;color:#3b7051">↗</div><h3>A new perspective</h3><p>Strategy / Website</p></article></div>`,
    `document.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => {document.querySelectorAll('[data-category]').forEach(card => {card.hidden = button.dataset.filter !== 'all' && card.dataset.category !== button.dataset.filter;});});`),
  web("dashboard", "Analytics dashboard", "A working dashboard that calculates metrics from an editable sample dataset.", "Application", "#56b9a5", "Pulse",
    `<span class="eyebrow">Your business, at a glance</span><h1>A clearer view of<br>what’s next.</h1><p>Sample dataset: change the period to calculate actual totals from the included records.</p>
<label for="period">Reporting period</label><select id="period"><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
<div class="grid" id="work"><div class="card"><p>Total revenue · sample data</p><strong class="metric" id="revenue"></strong></div><div class="card"><p>Orders · sample data</p><strong class="metric" id="orders"></strong></div><div class="card"><p>Average order value</p><strong class="metric" id="average"></strong></div></div><div class="card" style="margin-top:20px"><h3>Recent sample orders</h3><div id="records"></div></div>`,
    `const records = [{day:1,customer:'North Studio',amount:480},{day:2,customer:'Acme Supply',amount:125},{day:5,customer:'Oak & Co.',amount:295},{day:12,customer:'Fieldwork',amount:650},{day:24,customer:'New Perspective',amount:310}];\nfunction render(){const selected=records.filter(r=>r.day<=Number(document.querySelector('#period').value));const sum=selected.reduce((s,r)=>s+r.amount,0);document.querySelector('#revenue').textContent='$'+sum.toLocaleString();document.querySelector('#orders').textContent=selected.length;document.querySelector('#average').textContent='$'+Math.round(sum/selected.length);document.querySelector('#records').replaceChildren(...selected.map(r=>{const p=document.createElement('p');p.textContent=r.customer+' — $'+r.amount;return p;}));}document.querySelector('#period').onchange=render;render();`),
  web("store", "E-commerce starter", "A product catalog with a working local shopping cart. No payment processing.", "Commerce", "#b893db", "Objects",
    `<span class="eyebrow">Everyday, considered</span><h1>Fewer things.<br>Better things.</h1><p>Objects made for the way you live. This starter has a real cart stored in your browser; payments are not connected.</p>
<div class="grid" id="work"><article class="card"><div class="art">◒</div><h3>Studio ceramic bowl</h3><p>$38</p><button data-product="Studio ceramic bowl" data-price="38">Add to bag</button></article><article class="card"><div class="art" style="background:#e8ecdf">◰</div><h3>Linen notebook</h3><p>$24</p><button data-product="Linen notebook" data-price="24">Add to bag</button></article><article class="card"><div class="art" style="background:#f5e7dc">◯</div><h3>Everyday cup</h3><p>$28</p><button data-product="Everyday cup" data-price="28">Add to bag</button></article></div>
<div class="card" style="margin-top:24px"><h3>Your bag <span id="count"></span></h3><div id="cart"></div><p id="total"></p><button id="clear" class="secondary">Empty bag</button></div>`,
    `let cart=[];try{cart=JSON.parse(localStorage.getItem('objects-cart')||'[]');}catch{}function render(){document.querySelector('#count').textContent='('+cart.length+')';document.querySelector('#cart').replaceChildren(...cart.map(item=>{const p=document.createElement('p');p.textContent=item.name+' — $'+item.price;return p;}));document.querySelector('#total').textContent='Total: $'+cart.reduce((s,i)=>s+i.price,0);try{localStorage.setItem('objects-cart',JSON.stringify(cart));}catch{}}document.querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>{cart.push({name:b.dataset.product,price:Number(b.dataset.price)});render();});document.querySelector('#clear').onclick=()=>{cart=[];render();};render();`),
  web("saas", "SaaS application", "A usable task workspace with local task creation, completion and deletion.", "Application", "#6d9fe7", "Orbit",
    `<span class="eyebrow">Make room for your best work</span><h1>A little less busy.<br>A lot more done.</h1><p>A lightweight task workspace. Your tasks persist in this browser. No account or subscription required.</p><form id="task-form"><label for="task">What’s next?</label><input id="task" placeholder="Write your first task…" required maxlength="200"><button>Add task</button></form><div id="work" class="card" style="margin-top:30px"></div>`,
    `let tasks=[];try{tasks=JSON.parse(localStorage.getItem('orbit-tasks')||'[]');}catch{}function render(){const root=document.querySelector('#work');root.replaceChildren();if(!tasks.length){root.textContent='A clear space. Add your first task above.';}tasks.forEach((task,i)=>{const row=document.createElement('p'),toggle=document.createElement('button'),remove=document.createElement('button');toggle.textContent=(task.done?'✓ ':'○ ')+task.title;toggle.className='secondary';toggle.onclick=()=>{task.done=!task.done;render();};remove.textContent='Remove';remove.className='secondary';remove.onclick=()=>{tasks.splice(i,1);render();};row.append(toggle,remove);root.append(row);});try{localStorage.setItem('orbit-tasks',JSON.stringify(tasks));}catch{}}document.querySelector('#task-form').onsubmit=e=>{e.preventDefault();const input=document.querySelector('#task');if(input.value.trim())tasks.push({title:input.value.trim(),done:false});input.value='';render();};render();`),
  web("sports", "Sports analytics", "A filterable league table computed from an included sample match dataset.", "Application", "#62ae85", "Touchline",
    `<span class="eyebrow">Read the game differently</span><h1>Every match<br>tells a story.</h1><p>A sample league table calculated from match results. Change a result in app.js to update the standings.</p><div class="card" id="work"><h3>Sample league standings</h3><div id="standings"></div></div>`,
    `const matches=[['North', 'East',2,1],['West','South',0,0],['North','West',1,1],['East','South',3,0]];const teams={};matches.forEach(([a,b,x,y])=>{teams[a]??={played:0,points:0};teams[b]??={played:0,points:0};teams[a].played++;teams[b].played++;teams[a].points+=x>y?3:x===y?1:0;teams[b].points+=y>x?3:x===y?1:0;});Object.entries(teams).sort((a,b)=>b[1].points-a[1].points).forEach(([name,t],i)=>{const p=document.createElement('p');p.textContent=(i+1)+'. '+name+' — '+t.played+' played · '+t.points+' points';document.querySelector('#standings').append(p);});`),
  web("blank", "Blank website", "A minimal HTML, CSS and JavaScript project. No install required.", "Starter", "#8994a9", "Untitled",
    `<span class="eyebrow">A fresh start</span><h1>Your next idea<br>starts here.</h1><p>Edit index.html, styles.css and app.js to make this project your own.</p><button id="counter">Clicked 0 times</button><div id="work"></div>`,
    `let count=0;document.querySelector('#counter').onclick=event=>{event.target.textContent='Clicked '+(++count)+' times';};`),
  {
    id: "react", name: "React + TypeScript", description: "A real Vite React starter. Install and run after export.", framework: "React / Vite", category: "Full stack", color: "#64b6de", previewable: false,
    files: [
      { path: "package.json", content: JSON.stringify({ name: "nexbuildiq-react-app", private: true, version: "1.0.0", type: "module", scripts: { dev: "vite --host 127.0.0.1", build: "tsc && vite build" }, dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" }, devDependencies: { vite: "^7.0.0", typescript: "^5.9.0", "@types/react": "^19.0.0", "@types/react-dom": "^19.0.0" } }, null, 2) },
      { path: "index.html", content: `<!doctype html><html><head><title>Your React app</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>` },
      { path: "src/main.tsx", content: `import React, { useState } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport './style.css';\nfunction App(){const [count,setCount]=useState(0);return <main><small>BUILT WITH NEXBUILDIQ</small><h1>Make something<br/>that matters.</h1><p>React, TypeScript and a fresh start.</p><button onClick={()=>setCount(count+1)}>Clicked {count} times</button></main>}\ncreateRoot(document.getElementById('root')!).render(<App/>);\n` },
      { path: "src/style.css", content: styles },
      { path: "tsconfig.json", content: JSON.stringify({ compilerOptions: { target: "ES2022", lib: ["ES2022", "DOM"], jsx: "react-jsx", module: "ESNext", moduleResolution: "bundler", strict: true, noEmit: true, skipLibCheck: true }, include: ["src"] }, null, 2) },
      { path: "README.md", content: "# React starter\n\nInstall Node.js 24 or newer. Run `npm install` then `npm run dev`. This executes real project code on your own computer. Build with `npm run build`.\n\nThe hosted NexBuildIQ preview supports static HTML/CSS/JS only; this framework requires a local development server.\n" },
    ],
  },
  {
    id: "api", name: "REST API", description: "A runnable Node.js HTTP API with JSON responses. Zero external dependencies.", framework: "Node.js", category: "Backend", color: "#90ba73", previewable: false,
    files: [
      { path: "package.json", content: JSON.stringify({ name: "local-rest-api", version: "1.0.0", type: "module", scripts: { start: "node server.js" } }, null, 2) },
      { path: "server.js", content: `import {createServer} from 'node:http';\nconst server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(req.url==='/api/health'){res.end(JSON.stringify({status:'healthy',uptime:process.uptime()}));}else{res.statusCode=404;res.end(JSON.stringify({error:'Not found. Try /api/health'}));}});\nserver.listen(3000,'127.0.0.1',()=>console.log('API ready at http://127.0.0.1:3000/api/health'));\n` },
      { path: "README.md", content: "# REST API starter\n\nRun `node server.js` with Node.js 24+. Open http://127.0.0.1:3000/api/health . No dependencies required.\n\nArbitrary server processes are not exposed through the hosted NexBuildIQ preview.\n" },
    ],
  },
  {
    id: "database", name: "SQLite application", description: "A Python + SQLite task API with persistent storage and a JSON HTTP interface.", framework: "Python / SQLite", category: "Backend", color: "#dfa76e", previewable: false,
    files: [
      { path: "app.py", content: `import json, sqlite3\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\n\ndef connect():\n    db=sqlite3.connect('tasks.sqlite')\n    db.execute('CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL)')\n    return db\n\nclass Handler(BaseHTTPRequestHandler):\n    def respond(self, data, status=200):\n        self.send_response(status)\n        self.send_header('Content-Type','application/json')\n        self.end_headers()\n        self.wfile.write(json.dumps(data).encode())\n    def do_GET(self):\n        if self.path!='/tasks': return self.respond({'error':'Not found'},404)\n        with connect() as db:\n            self.respond([{'id':r[0],'title':r[1]} for r in db.execute('SELECT id,title FROM tasks')])\n    def do_POST(self):\n        if self.path!='/tasks': return self.respond({'error':'Not found'},404)\n        try:\n            length=int(self.headers.get('Content-Length','0'))\n            if length>16000: return self.respond({'error':'Too large'},413)\n            title=json.loads(self.rfile.read(length)).get('title','').strip()\n            if not title: return self.respond({'error':'Title required'},400)\n        except (ValueError, AttributeError): return self.respond({'error':'Invalid JSON'},400)\n        with connect() as db:\n            cursor=db.execute('INSERT INTO tasks(title) VALUES (?)',(title,))\n            self.respond({'id':cursor.lastrowid,'title':title},201)\n\nprint('Task API: http://127.0.0.1:8000/tasks')\nHTTPServer(('127.0.0.1',8000),Handler).serve_forever()\n` },
      { path: "README.md", content: '# SQLite task API\n\nRequires Python 3.10+, no third-party modules. Run `python app.py`. GET /tasks lists tasks. POST /tasks with JSON `{"title":"First task"}` creates one. Stored locally in tasks.sqlite.\n\nRun after export; hosted process execution is not enabled.\n' },
    ],
  },
  {
    id: "ai", name: "Local AI application", description: "A Node.js chat server connected directly to local Ollama. No paid AI API.", framework: "Node.js / Ollama", category: "AI", color: "#a78bfa", previewable: false,
    files: [
      { path: "package.json", content: JSON.stringify({ name: "local-ai-app", version: "1.0.0", type: "module", scripts: { start: "node server.js" } }, null, 2) },
      { path: "server.js", content: `import { createServer } from 'node:http';\nconst page='<!doctype html><html><head><title>Local AI</title></head><body><h1>Your local AI</h1><p>Requires Ollama on this computer.</p><form><input name="prompt" required placeholder="Ask something"><button>Send</button></form><pre></pre><script>document.querySelector("form").onsubmit=async e=>{e.preventDefault();const output=document.querySelector("pre");output.textContent="Waiting for Ollama…";try{const r=await fetch("/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt:new FormData(e.target).get("prompt")})});const d=await r.json();output.textContent=d.message?.content||d.error;}catch{output.textContent="Server unavailable";}};</script></body></html>';\ncreateServer(async(req,res)=>{if(req.method==='GET'&&req.url==='/'){res.setHeader('Content-Type','text/html');return res.end(page);}if(req.method!=='POST'||req.url!=='/chat'){res.writeHead(404);return res.end();}res.setHeader('Content-Type','application/json');let body='';for await (const chunk of req){body+=chunk;if(body.length>16000){res.writeHead(413);return res.end(JSON.stringify({error:'Too large'}));}}try{const {prompt}=JSON.parse(body);const r=await fetch('http://127.0.0.1:11434/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OLLAMA_MODEL||'qwen2.5-coder:7b',messages:[{role:'user',content:String(prompt)}],stream:false}),signal:AbortSignal.timeout(120000)});res.writeHead(r.status);res.end(await r.text());}catch{res.writeHead(503);res.end(JSON.stringify({error:'Ollama unavailable. Start ollama serve and install your selected model.'}));}}).listen(3000,'127.0.0.1',()=>console.log('Open http://127.0.0.1:3000'));\n` },
      { path: "README.md", content: "# Local AI application\n\nInstall Node.js 24+ and Ollama from https://ollama.com . Download a model with `ollama pull qwen2.5-coder:7b` (requires disk space and bandwidth). Start Ollama, then `node server.js`. Open http://127.0.0.1:3000 . Set OLLAMA_MODEL to an installed model if needed. No external API calls or paid fallback.\n" },
    ],
  },
];

export function getStarter(id: string): Starter {
  const template = starters.find(t => t.id === id);
  if (!template) throw Object.assign(new Error("Unknown project template."), { status: 400 });
  return template;
}
