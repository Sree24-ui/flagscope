// Flagscope overlay styles. Direction "Signal trace" (Refero screens: Vercel deployment build steps 73675061, Steel session
// request log 3fd6fb3a, Kit vertical automation 98bbce40): near-black canvas, hairline rules, sentence-case labels, mono only
// for evidence. The pipeline and the checks are one vertical rail: solid green while the signal is confirmed, dashed after.
// Coral means failing, blue means focus. 4px grid; sizes 12/13/17.
export const STYLES = `
:host{all:initial !important;display:block !important;position:static !important;width:0 !important;height:0 !important;overflow:visible !important;
  --bg:#070809;--panel:#0b0c0e;--raised:#141518;--hover:#1c1d21;
  --line:rgb(255 255 255/.08);--line-strong:rgb(255 255 255/.16);
  --text:#f2f2f3;--dim:#a9abb0;--mute:#8b8d93;
  --accent:#56c2ff;--key:#e6e6e6;
  --fail:#ff6b6b;--fail-bg:#2a1315;--warn:#f5b74f;--ok:#5bd48a;--rail:#3ab774;
  --ease:cubic-bezier(.2,.8,.2,1);
  --ui:Inter,Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"Geist Mono","JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
*{box-sizing:border-box}
[hidden]{display:none !important}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:inherit}
button:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}
::selection{background:rgb(86 194 255/.3);color:var(--text)}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:var(--line-strong);border-radius:8px;border:3px solid var(--panel)}::-webkit-scrollbar-track{background:transparent}
code,.mono{font-family:var(--mono);font-size:12px;font-variant-numeric:tabular-nums;letter-spacing:.01em}
svg.i{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;width:16px;height:16px;flex:none}

.fs{position:fixed;top:0;right:0;bottom:0;z-index:2147483000;width:min(440px,100vw);display:flex;flex-direction:column;background:var(--panel);color:var(--text);
  font:400 13px/1.5 var(--ui);-webkit-font-smoothing:antialiased;border-left:1px solid var(--line-strong);box-shadow:-24px 0 48px -24px rgb(0 0 0/.7);
  padding-right:env(safe-area-inset-right)}
.fs.wide{width:100vw}
.head{display:flex;align-items:center;gap:8px;padding:12px 12px 12px 16px;flex:none}
.brand{display:flex;align-items:center;gap:8px;font-weight:500;font-size:14px;letter-spacing:-.005em}
.brand svg{width:18px;height:18px;color:var(--accent)}
.meta{color:var(--mute);font:400 11px var(--mono);letter-spacing:.02em;padding:2px 6px;border-radius:4px;box-shadow:inset 0 0 0 1px var(--line)}
.sp{flex:1}
.ibtn{width:32px;height:32px;border-radius:8px;display:grid;place-items:center;color:var(--mute)}
.ibtn:hover{background:var(--raised);color:var(--text)}
.tabs{display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none;flex:none}
.tab{height:36px;padding:0 8px;display:flex;align-items:center;gap:6px;color:var(--mute);font-weight:500;font-size:13px;white-space:nowrap;border-bottom:1px solid transparent;margin-bottom:-1px}
.tab:hover{color:var(--text)}
.tab[aria-selected=true]{color:var(--text);border-bottom-color:var(--text)}
.n{font:500 11px var(--mono);color:var(--mute)}.n.fail{color:var(--fail)}.n.warn{color:var(--warn)}.n.ok{color:var(--ok)}
.body{flex:1;overflow:auto;padding:20px 16px 24px;outline-offset:-2px}
.foot{flex:none;padding:8px 16px;border-top:1px solid var(--line);color:var(--mute);font:400 12px/1.5 var(--ui)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

h2{font:500 13px var(--ui);color:var(--text);margin:24px 0 8px}h2:first-child{margin-top:0}
.vh{display:flex;align-items:flex-start;gap:12px}.vh .btn{margin-left:auto;flex:none}
.verdict{font:500 17px/1.35 var(--ui);letter-spacing:-.01em;margin:0 0 4px;text-wrap:balance;padding-top:2px}
.sub{color:var(--dim);font-size:13px;margin:0 0 20px;max-width:60ch}
.note{color:var(--mute);font-size:12px}

.rail{list-style:none;margin:0;padding:0}
.rail .check{position:relative;padding-left:24px}
.rail .check::before{content:"";position:absolute;left:7px;top:32px;bottom:-12px;width:2px;background:repeating-linear-gradient(var(--line-strong) 0 3px,transparent 3px 7px)}
.rail .check.on::before{background:var(--rail);border-radius:1px}
.rail .check:last-child::before,.rail.plain .check::before{display:none}
.rail.fresh .check.on::before{transform-origin:top;animation:grow .28s var(--ease) both;animation-delay:calc(var(--i) * 70ms)}
@keyframes grow{from{transform:scaleY(0)}}
.node{position:absolute;left:0;top:12px;width:16px;height:16px;display:grid;place-items:center;background:var(--panel)}
.rail.plain{margin-top:-4px}
.hd{width:100%;display:grid;grid-template-columns:1fr 16px;gap:12px;align-items:start;padding:10px 8px 12px;border-radius:8px;min-height:44px}
.hd:hover,.hd[aria-expanded=true]{background:var(--raised)}
.hd[aria-expanded=true]{border-radius:8px 8px 0 0}
.stage{display:block;font-size:12px;line-height:18px;color:var(--mute)}.check.fail .stage{color:var(--fail)}.check.warn .stage{color:var(--warn)}
.stop{color:var(--mute)}
.ttl{display:block;font-weight:500;font-size:13px;line-height:1.45}
.what{display:block;color:var(--dim);margin-top:2px}
.ev{display:block;margin-top:6px;font:400 12px/1.5 var(--mono);color:var(--mute);overflow-wrap:anywhere}
.ev::before{content:"› "}.check.pass .ev{display:none}
.chev{margin-top:20px;color:var(--mute);transition:transform .15s var(--ease)}.hd[aria-expanded=true] .chev{transform:rotate(90deg)}
.check:not(:has(.stage)) .chev{margin-top:2px}
.detail{padding:4px 8px 16px;background:var(--raised);border-radius:0 0 8px 8px;margin-bottom:8px}
.detail dl{margin:0;display:grid;grid-template-columns:96px 1fr;gap:8px 12px;font-size:13px}
.detail dt{color:var(--mute);font-size:12px;line-height:1.6}.hd[aria-expanded=true] .ev{display:none}.detail dd{margin:0;color:var(--dim);overflow-wrap:anywhere}
.detail .mono{display:block;color:var(--text)}
.actions{display:flex;gap:8px;margin-top:16px;align-items:center;flex-wrap:wrap}
.err{margin-top:8px;padding:8px 12px;border-radius:8px;background:var(--fail-bg);box-shadow:inset 0 0 0 1px rgb(255 99 99/.25);color:#ffc9c9;font-size:13px}
.btn{height:32px;padding:0 12px;border-radius:8px;font-weight:500;font-size:13px;display:inline-flex;align-items:center;gap:8px;background:var(--raised);color:var(--text);box-shadow:inset 0 0 0 1px var(--line-strong),inset 0 1px 0 rgb(255 255 255/.05)}
.btn:hover{background:var(--hover)}.btn:active{transform:translateY(1px)}
.btn.sm{height:28px;padding:0 10px;font-size:12px}
.btn.pri{background:var(--key);color:var(--bg);box-shadow:inset 0 1px 0 rgb(255 255 255/.7),0 1px 2px rgb(0 0 0/.4)}.btn.pri:hover{background:#fff}
.btn[disabled]{opacity:.5;cursor:not-allowed}
.spin{width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:sp .7s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}

.scroll{overflow-x:auto;border-radius:12px;border:1px solid var(--line)}
.tbl{width:100%;border-collapse:collapse;font-size:13px}
.tbl th{font:500 12px var(--ui);color:var(--mute);text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);background:var(--bg)}
.tbl td{padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top;white-space:nowrap}.tbl tr:last-child td{border-bottom:0}.tbl :is(th,td):first-child{padding-left:12px}.tbl :is(th,td):last-child{padding-right:12px}
.tag{font:500 11px var(--mono);letter-spacing:.04em;color:var(--mute)}.tag.on{color:var(--ok)}.tag.exp{color:var(--accent)}
.kv{display:grid;grid-template-columns:104px 1fr;gap:8px 12px;font-size:13px;margin:0;padding:12px;border-radius:12px;border:1px solid var(--line)}.kv dt{color:var(--mute)}.kv dd{margin:0;overflow-wrap:anywhere}
.stat{display:flex;gap:16px;flex-wrap:wrap;padding:10px 12px;border-radius:12px;background:var(--bg);border:1px solid var(--line);font:400 12px var(--mono);color:var(--dim);margin-bottom:12px}.stat b{font-weight:500;color:var(--text)}
.row{display:grid;grid-template-columns:56px 1fr auto;gap:8px 12px;align-items:baseline;padding:8px 4px;border-bottom:1px solid var(--line)}
.row .t{color:var(--mute);font:400 12px var(--mono)}.row .nm{font:400 12px var(--mono);color:var(--text);overflow-wrap:anywhere}.row .u{display:block;color:var(--mute)}
.code{padding:8px 12px;border-radius:8px;background:var(--bg);border:1px solid var(--line);font:400 12px/1.5 var(--mono);color:var(--dim);overflow:auto;overflow-wrap:anywhere}
.matrix{width:100%;border-collapse:collapse;font-size:13px}
.matrix th{font:500 12px var(--ui);color:var(--mute);text-align:left;padding:10px 8px 10px 12px;border-bottom:1px solid var(--line);background:var(--bg)}
.matrix td{padding:8px 8px 8px 12px;border-bottom:1px solid var(--line)}.matrix tr:last-child td{border-bottom:0}
.cellb{display:flex;gap:8px;align-items:flex-start}.cellb small{display:block;color:var(--mute);font:400 11px var(--mono);white-space:nowrap}
.steps{list-style:none;margin:8px 0 0;padding:0;font-size:13px}
.steps li{display:grid;grid-template-columns:24px 1fr auto;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}
.steps .x{color:var(--mute);font:400 12px var(--mono)}.steps .bad{color:var(--fail)}
.shot{display:block;max-width:min(100%,320px);max-height:260px;object-fit:contain;border-radius:8px;margin-top:8px;border:1px solid var(--line);background:var(--bg)}
.stale{color:var(--warn)}

.launch{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483000;height:40px;padding:0 14px 0 12px;border-radius:10px;background:var(--panel);color:var(--text);
  box-shadow:inset 0 0 0 1px var(--line-strong),inset 0 1px 0 rgb(255 255 255/.06),0 12px 32px -12px rgb(0 0 0/.7);display:flex;align-items:center;gap:8px;font:500 13px var(--ui)}
.launch svg{width:18px;height:18px;color:var(--accent)}.launch:hover{background:var(--raised)}

@media (max-width:480px){.tabs{gap:0;padding:0 8px}.tab{padding:0 6px;gap:4px}.head{padding-left:12px}.meta{display:none}}
@media (max-width:720px){.fs{width:100vw}.detail{padding-left:12px}.detail dl{grid-template-columns:1fr;gap:2px}.detail dd{margin-bottom:8px}.kv{grid-template-columns:1fr;gap:2px}.kv dd{margin-bottom:8px}}
@media (pointer:coarse){.ibtn{width:44px;height:44px}.tab{height:44px;padding:0 12px}.btn,.btn.sm{height:44px}.hd{padding:12px 8px}}
@media (pointer:coarse) and (max-width:480px){.tab{padding:0 7px}}
@media (prefers-reduced-motion:reduce){.chev{transition:none}.rail .check::before{animation:none !important}.spin{animation:none;border-style:dotted}}
`
