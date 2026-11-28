// Flagscope overlay styles. Direction: an instrument panel at night. Quiet graphite chrome, ONE accent (signal blue) used
// for selection and the primary action, semantic colours only where they mean something, richness reserved for the
// pipeline trace and the mono evidence lines. 4px grid. Sizes 12/13/14/18/22, weights 400/500.
export const STYLES = `
:host{all:initial !important;display:block !important;position:static !important;width:0 !important;height:0 !important;overflow:visible !important;
  --bg:oklch(0.16 0.006 255);--panel:oklch(0.2 0.006 255);--raised:oklch(0.245 0.007 255);--hover:oklch(0.28 0.008 255);
  --line:oklch(0.95 0.005 255 / .1);--line-strong:oklch(0.95 0.005 255 / .18);
  --text:oklch(0.95 0.004 255);--dim:oklch(0.78 0.01 255);--mute:oklch(0.7 0.012 255);
  --accent:oklch(0.8 0.1 235);--on-accent:oklch(0.2 0.03 235);
  --fail:oklch(0.74 0.17 25);--fail-bg:oklch(0.3 0.07 25);--warn:oklch(0.84 0.13 85);--ok:oklch(0.8 0.13 155);
  --ease:cubic-bezier(.2,.8,.2,1);
  --ui:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
*{box-sizing:border-box}
[hidden]{display:none !important}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:inherit}
button:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}
::selection{background:oklch(0.4 0.08 235);color:var(--text)}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:var(--line-strong);border-radius:8px;border:3px solid var(--panel)}::-webkit-scrollbar-track{background:transparent}
code,.mono{font-family:var(--mono);font-size:12px;font-variant-numeric:tabular-nums}
svg.i{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;width:16px;height:16px;flex:none}

.fs{position:fixed;top:0;right:0;bottom:0;z-index:2147483000;width:min(440px,100vw);display:flex;flex-direction:column;background:var(--panel);color:var(--text);
  font:400 14px/1.5 var(--ui);-webkit-font-smoothing:antialiased;border-left:1px solid var(--line);box-shadow:-16px 0 40px -24px oklch(0 0 0/.55);
  padding-right:env(safe-area-inset-right)}
.fs.wide{width:100vw}
.head{display:flex;align-items:center;gap:8px;padding:12px 12px 8px 16px;flex:none}
.brand{display:flex;align-items:center;gap:8px;font-weight:500;font-size:16px}
.brand svg{width:20px;height:20px;color:var(--accent)}
.meta{color:var(--mute);font:400 12px var(--mono);margin-left:4px}
.sp{flex:1}
.ibtn{width:32px;height:32px;border-radius:8px;display:grid;place-items:center;color:var(--dim)}
.ibtn:hover{background:var(--hover);color:var(--text)}
.tabs{display:flex;gap:4px;padding:0 12px;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none;flex:none}
.tab{height:40px;padding:0 8px;display:flex;align-items:center;gap:6px;color:var(--mute);font-weight:500;font-size:13px;white-space:nowrap;border-bottom:2px solid transparent;margin-bottom:-1px}
.tab:hover{color:var(--text)}
.tab[aria-selected=true]{color:var(--text);border-bottom-color:var(--accent)}
.n{font:500 12px var(--mono);color:var(--mute)}.n.fail{color:var(--fail)}.n.warn{color:var(--warn)}.n.ok{color:var(--ok)}
.body{flex:1;overflow:auto;padding:16px 16px 24px;outline-offset:-2px}
.foot{flex:none;padding:8px 16px;border-top:1px solid var(--line);color:var(--mute);font-size:12px;line-height:1.4}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

h2{font:500 12px var(--ui);color:var(--mute);margin:24px 0 8px}h2:first-child{margin-top:0}
.verdict{font:500 20px/1.3 var(--ui);margin:0 0 4px;text-wrap:balance}
.verdict.fail{color:var(--text)}.verdict .k{color:var(--fail)}.verdict .w{color:var(--warn)}.verdict .g{color:var(--ok)}
.sub{color:var(--dim);font-size:13px;margin:0 0 16px;max-width:60ch}
.note{color:var(--mute);font-size:12px}

.trace{margin:12px 0 4px;padding:8px 4px 0;border-radius:12px;background:var(--bg);border:1px solid var(--line)}
.trace svg{display:block;width:100%;height:auto;overflow:visible}
.trace text{font:500 11px var(--ui);fill:var(--mute)}.trace .bad{fill:var(--fail)}.trace .good{fill:var(--dim)}
.trace-cap{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:0 12px 8px;color:var(--mute);font-size:12px;min-height:32px}
.link{color:var(--accent);font-weight:500;padding:4px 0}.link:hover{text-decoration:underline;text-underline-offset:3px}
.pulse{stroke-dasharray:var(--len);animation:draw .9s var(--ease) both}
@keyframes draw{from{stroke-dashoffset:var(--len)}to{stroke-dashoffset:0}}

.checks{list-style:none;margin:16px 0 0;padding:0;border-top:1px solid var(--line)}
.check{border-bottom:1px solid var(--line)}
.hd{width:100%;display:grid;grid-template-columns:16px 1fr 16px;gap:12px;align-items:start;padding:12px 4px;border-radius:8px;min-height:44px}
.hd:hover{background:var(--raised)}
.hd .st{margin-top:3px}
.ttl{font-weight:500;line-height:1.4}.ttl span{font-weight:400;color:var(--dim)}
.ev{display:block;margin-top:4px;font:400 12px/1.5 var(--mono);color:var(--mute);overflow-wrap:anywhere}
.chev{margin-top:4px;color:var(--mute);transition:transform .15s var(--ease)}.hd[aria-expanded=true] .chev{transform:rotate(90deg)}
.detail{padding:0 4px 16px 32px}
.detail dl{margin:0;display:grid;grid-template-columns:96px 1fr;gap:8px 12px;font-size:13px}
.detail dt{color:var(--mute)}.detail dd{margin:0;color:var(--dim);overflow-wrap:anywhere}
.detail .mono{display:block;color:var(--text)}
.actions{display:flex;gap:8px;margin-top:12px;align-items:center;flex-wrap:wrap}
.err{margin-top:8px;padding:8px 12px;border-radius:8px;background:var(--fail-bg);color:oklch(0.9 0.05 25);font-size:13px}
.btn{height:32px;padding:0 12px;border-radius:8px;font-weight:500;font-size:13px;display:inline-flex;align-items:center;gap:8px;background:var(--raised);box-shadow:inset 0 0 0 1px var(--line-strong)}
.btn:hover{background:var(--hover)}.btn:active{transform:translateY(1px)}
.btn.pri{background:var(--text);color:var(--bg);box-shadow:none}.btn.pri:hover{background:oklch(0.88 0.004 255)}
.btn[disabled]{opacity:.5;cursor:not-allowed}
.spin{width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:sp .7s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}

.scroll{overflow-x:auto;border-radius:8px}
.tbl{width:100%;border-collapse:collapse;font-size:13px}
.tbl th{font:500 12px var(--ui);color:var(--mute);text-align:left;padding:0 12px 8px 4px;border-bottom:1px solid var(--line)}
.tbl td{padding:8px 12px 8px 4px;border-bottom:1px solid var(--line);vertical-align:top;white-space:nowrap}
.tag{font:500 12px var(--ui);color:var(--dim)}.tag.on{color:var(--ok)}.tag.exp{color:var(--accent)}
.kv{display:grid;grid-template-columns:104px 1fr;gap:8px 12px;font-size:13px;margin:0}.kv dt{color:var(--mute)}.kv dd{margin:0;overflow-wrap:anywhere}
.stat{display:flex;gap:16px;flex-wrap:wrap;padding:8px 12px;border-radius:8px;background:var(--bg);border:1px solid var(--line);font-size:12px;color:var(--dim);margin-bottom:12px}.stat b{font:500 12px var(--mono);color:var(--text)}
.row{display:grid;grid-template-columns:56px 1fr auto;gap:8px 12px;align-items:baseline;padding:8px 4px;border-bottom:1px solid var(--line)}
.row .t{color:var(--mute);font:400 12px var(--mono)}.row .nm{font:400 12px var(--mono);color:var(--text);overflow-wrap:anywhere}.row .u{display:block;color:var(--mute)}
.code{padding:8px 12px;border-radius:8px;background:var(--bg);border:1px solid var(--line);font:400 12px/1.5 var(--mono);color:var(--dim);overflow:auto;overflow-wrap:anywhere}
.matrix{width:100%;border-collapse:collapse;font-size:13px}
.matrix th{font:500 12px var(--ui);color:var(--mute);text-align:left;padding:0 8px 8px 0;border-bottom:1px solid var(--line)}
.matrix td{padding:8px 8px 8px 0;border-bottom:1px solid var(--line)}
.cellb{display:flex;gap:8px;align-items:flex-start}.cellb small{display:block;color:var(--mute);font-size:12px;white-space:nowrap}
.steps{list-style:none;margin:8px 0 0;padding:0;font-size:13px}
.steps li{display:grid;grid-template-columns:24px 1fr auto;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}
.steps .x{color:var(--mute);font:400 12px var(--mono)}.steps .bad{color:var(--fail)}
.shot{display:block;max-width:min(100%,320px);max-height:260px;object-fit:contain;border-radius:8px;margin-top:8px;border:1px solid var(--line);background:var(--bg)}
.stale{color:var(--warn)}

.launch{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483000;height:40px;padding:0 16px 0 12px;border-radius:20px;background:var(--panel);color:var(--text);
  box-shadow:0 0 0 1px var(--line-strong),0 8px 24px -8px oklch(0 0 0/.55);display:flex;align-items:center;gap:8px;font:500 13px var(--ui)}
.launch svg{width:18px;height:18px;color:var(--accent)}.launch:hover{background:var(--raised)}

@media (max-width:480px){.tabs{gap:0;padding:0 8px}.tab{padding:0 6px;gap:4px}.head{padding-left:12px}}
@media (max-width:720px){.fs{width:100vw}.detail{padding-left:28px}.detail dl{grid-template-columns:1fr;gap:4px}.kv{grid-template-columns:1fr;gap:2px}.kv dd{margin-bottom:8px}}
@media (pointer:coarse){.ibtn{width:44px;height:44px}.tab{height:44px;padding:0 12px}.btn{height:44px}.link{padding:12px 0}.hd{padding:12px 4px}}
@media (prefers-reduced-motion:reduce){.chev{transition:none}.pulse{animation:none}.spin{animation:none;border-style:dotted}}
`
