import { useEffect, useRef, useState } from 'react';
import './architecture.css';
import { createPortal } from 'react-dom';
import { COMPONENT_CONFIG } from './architectureConfig.js';
import { getRequestEvents, subscribeRequests } from '../api/requestTelemetry.js';

const NODES = [
  { id: 'users', x: 380, y: 25, w: 280, h: 80, icon: 'browser', name: 'Clients & dashboard', sub: 'modelmint.duckdns.org', detail: 'Browsers and API clients use the same public HTTPS endpoint. An API key is required for protected operations.', facts: ['Public HTTPS · TCP 443', 'DNS points to the load balancer', 'The frontend proxies /api/ requests'] },
  { id: 'lb', x: 350, y: 155, w: 340, h: 90, icon: 'balance', name: 'Google Cloud load balancer', sub: 'HTTPS termination · readiness checks', detail: 'The managed external Application Load Balancer routes requests to eligible application instances. Distribution is not guaranteed to alternate or split evenly.', facts: ['Google-managed TLS certificate', 'Backend port 8080 · HTTP', 'Health check: GET /ready', 'Independent of both application VMs'] },
  { id: 'primary', x: 100, y: 330, w: 315, h: 95, icon: 'server', name: 'Primary application', sub: 'us-central1-a · 10.42.0.2', detail: 'Nginx serves the dashboard and proxies the FastAPI backend. This VM also hosts the shared data services and the only validation worker.', facts: ['Private IP · 10.42.0.2', 'Nginx → FastAPI :8000', 'Runs schema migrations', 'Own process-local model cache'] },
  { id: 'secondary', x: 625, y: 330, w: 315, h: 95, icon: 'server', name: 'Secondary application', sub: 'us-central1-b · 10.42.0.3', detail: 'An application-only VM using the primary’s PostgreSQL and MinIO services. It can serve existing models by downloading artifacts into its local cache.', facts: ['Private IP · 10.42.0.3', 'Same API-key pepper and database', 'Skips schema migrations', 'Own process-local model cache'] },
  { id: 'db', x: 70, y: 550, w: 270, h: 90, icon: 'database', name: 'PostgreSQL 16', sub: 'Registry · keys · jobs', detail: 'One shared database stores model metadata, API-key hashes, inference logs and validation job state. It stays on the primary VM; there is no database replica in this topology.', facts: ['Primary private IP · TCP 5432', 'Persistent Docker volume', 'Private access from application nodes', 'Unavailable when the primary VM stops'] },
  { id: 'storage', x: 385, y: 550, w: 270, h: 90, icon: 'bucket', name: 'MinIO object storage', sub: 'Shared model artifacts', detail: 'The S3-compatible store keeps uploaded model bytes. Both applications download artifacts into local caches for inference. Original files were retained during migration.', facts: ['Primary private IP · TCP 9000', 'Bucket · modelmint', 'Persistent Docker volume', 'Console is not published'] },
  { id: 'worker', x: 700, y: 550, w: 270, h: 90, icon: 'worker', name: 'Validation worker', sub: 'One worker on primary VM', detail: 'Claims queued model validations from PostgreSQL, reads artifacts and records results. Prediction requests are handled by the application nodes, not this worker.', facts: ['PostgreSQL row locks claim jobs', 'Reads shared artifact storage', 'Runs separately from FastAPI', 'Stops with the primary VM'] },
  { id: 'ci', x: 745, y: 155, w: 280, h: 90, icon: 'pipeline', name: 'GitHub Actions', sub: 'Test → build → deploy', detail: 'Pushes to codex/main-before-three-peer run CI, build one image release, and deploy primary then secondary through IAP. Deployments are sequential, not an atomic two-node transaction.', facts: ['Workload Identity Federation', 'IAP SSH · no permanent key file', 'Primary first, then secondary', 'Readiness gate and container rollback'] },
];
const SCENARIOS = {
  normal: { label: 'Request routing', text: 'Eligible application nodes share incoming requests. Both depend on the primary’s database and object store.', active: ['users', 'lb', 'primary', 'secondary', 'db', 'storage'] },
  upload: { label: 'Upload & validate', text: 'Either API receives an upload, persists its artifact and queues validation. The primary worker records the result in PostgreSQL.', active: ['users', 'lb', 'primary', 'secondary', 'db', 'storage', 'worker'] },
  app: { label: 'Primary app stopped', text: 'SIMULATION · After health checks detect failure, new requests can reach the secondary. PostgreSQL, MinIO and the worker must remain running. In-flight requests may fail.', active: ['users', 'lb', 'secondary', 'db', 'storage', 'worker'], down: ['primary'] },
  vm: { label: 'Primary VM stopped', text: 'SIMULATION · Both applications lose their shared database and artifacts. The secondary cannot provide normal service. This topology demonstrates traffic distribution, not whole-VM failover.', active: ['users', 'lb'], down: ['primary', 'db', 'storage', 'worker'], degraded: ['secondary'] },
};
function Symbols() {
  return <defs>
    <marker id="arch-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 8 4 0 8" fill="currentColor" /></marker>
    <symbol id="arch-browser" viewBox="0 0 32 32"><rect x="3" y="5" width="26" height="22" rx="3"/><path d="M3 12h26M8 9h1m3 0h1M12 18l-3 3 3 3m8-6 3 3-3 3"/></symbol>
    <symbol id="arch-balance" viewBox="0 0 32 32"><path d="M16 3v9M6 22v-6h20v6M16 12v10"/><rect x="2" y="22" width="8" height="7" rx="2"/><rect x="12" y="22" width="8" height="7" rx="2"/><rect x="22" y="22" width="8" height="7" rx="2"/><circle cx="16" cy="6" r="4"/></symbol>
    <symbol id="arch-server" viewBox="0 0 32 32"><rect x="4" y="3" width="24" height="11" rx="3"/><rect x="4" y="18" width="24" height="11" rx="3"/><path d="M9 8h1m4 0h9M9 23h1m4 0h9"/></symbol>
    <symbol id="arch-database" viewBox="0 0 32 32"><ellipse cx="16" cy="7" rx="11" ry="4"/><path d="M5 7v18c0 5 22 5 22 0V7M5 16c0 5 22 5 22 0"/></symbol>
    <symbol id="arch-bucket" viewBox="0 0 32 32"><ellipse cx="16" cy="6" rx="12" ry="4"/><path d="m4 6 4 21c1 4 15 4 16 0l4-21M9 15c4 3 10 3 14 0"/></symbol>
    <symbol id="arch-worker" viewBox="0 0 32 32"><rect x="7" y="7" width="18" height="18" rx="4"/><path d="M12 1v6m8-6v6M12 25v6m8-6v6M1 12h6m-6 8h6m18-8h6m-6 8h6m-19-4 3 3 6-7"/></symbol>
    <symbol id="arch-pipeline" viewBox="0 0 32 32"><circle cx="6" cy="7" r="4"/><circle cx="26" cy="16" r="4"/><circle cx="6" cy="25" r="4"/><path d="M6 11v10m4-14h6c7 0 0 9 6 9M10 25h6c7 0 0-9 6-9"/></symbol>
  </defs>;
}

function ComponentDetails({ node }) {
  const [copied, setCopied] = useState('');
  async function copy(label, value) {
    try { await navigator.clipboard.writeText(value); setCopied(`${label} copied`); }
    catch { setCopied('Copy unavailable; select the value to copy manually.'); }
  }
  return <>
    <div className="arch-label">COMPONENT CONFIGURATION</div>
    <svg className="arch-detail-icon" viewBox="0 0 32 32" aria-hidden="true"><use href={`#arch-${node.icon}`} /></svg>
    <h2>{node.name}</h2><p>{node.detail}</p>
    <div className="arch-config-source">Deployment snapshot · configured values, not live discovery. Public VM addresses may change.</div>
    <div className="arch-config-groups">{COMPONENT_CONFIG[node.id].map((group, i) => <details key={node.id + group.title} open={i < 2}>
      <summary>{group.title}</summary><dl>{group.rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><span>{value}</span><button title={`Copy ${label}`} aria-label={`Copy ${label}`} onClick={() => copy(label, value)}>⧉</button></dd></div>)}</dl>
    </details>)}</div>
    <div role="status" className="arch-copy-status">{copied}</div>
    <div className="arch-inspector-note">Secrets stay on the servers. A successful readiness request checks PostgreSQL, not every component’s health.</div>
  </>;
}

export default function Architecture() {
  const [hover, setHover] = useState(null);
  const [events, setEvents] = useState(getRequestEvents);
  const [live, setLive] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState('lb');
  const [scenario, setScenario] = useState('normal');
  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 1 });
  const [probe, setProbe] = useState({ busy: false, primary: 0, secondary: 0, other: 0, failed: 0, total: 0 });
  const svg = useRef(null), drag = useRef(null), abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => subscribeRequests(setEvents), []);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 500); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!live) return;
    let stopped = false, timer;
    const controller = new AbortController();
    async function poll() {
      if (document.visibilityState === 'visible') {
        const timeout = setTimeout(() => controller.abort(), 10000);
        try { await fetch(`/ready?live=${Date.now()}`, { cache: 'no-store', signal: controller.signal }); } catch { /* The telemetry stream records failures. */ }
        finally { clearTimeout(timeout); }
      }
      if (!stopped && !controller.signal.aborted) timer = setTimeout(poll, 2000);
      else if (!stopped) setLive(false);
    }
    poll();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [live]);
  function showHover(event, id) {
    const rect = event.currentTarget.getBoundingClientRect();
    setHover({ id, x: Math.max(12, Math.min(rect.right + 10, window.innerWidth - 314)), y: Math.max(12, Math.min(rect.top, window.innerHeight - 270)) });
  }
  useEffect(() => {
    const escape = e => { if (e.key === 'Escape') { setExpanded(false); setHover(null); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);
  const mode = SCENARIOS[scenario], node = NODES.find(n => n.id === selected);
  function zoom(delta) { setCamera(c => ({ ...c, zoom: Math.min(2.2, Math.max(.65, c.zoom + delta)) })); }
  function startDrag(e) {
    if (e.target.closest('[data-node]')) return;
    const box = svg.current.getBoundingClientRect();
    drag.current = { x: e.clientX, y: e.clientY, cx: camera.x, cy: camera.y, ratio: Math.max(1040 / box.width, 690 / box.height) };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  async function sample() {
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    let counts = { busy: true, primary: 0, secondary: 0, other: 0, failed: 0, total: 0 };
    setProbe(counts);
    for (let i = 0; i < 12; i++) {
      if (controller.signal.aborted) return;
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(`/ready?probe=${Date.now()}-${i}`, { cache: 'no-store', signal: controller.signal });
        const id = response.headers.get('x-modelmint-instance');
        counts = { ...counts, total: counts.total + 1, [response.ok ? (id === 'primary' || id === 'secondary' ? id : 'other') : 'failed']: counts[response.ok ? (id === 'primary' || id === 'secondary' ? id : 'other') : 'failed'] + 1 };
      } catch {
        counts = { ...counts, total: counts.total + 1, failed: counts.failed + 1 };
      } finally { clearTimeout(timer); }
      setProbe({ ...counts });
      if (controller.signal.aborted) break;
    }
    setProbe({ ...counts, busy: false });
  }
  const paths = [
    ['users', 'lb', 'M520 105V155', 'HTTPS · 443', 535, 133],
    ['lb', 'primary', 'M430 245V280H258V330', 'HTTP · 8080', 190, 297],
    ['lb', 'secondary', 'M610 245V280H782V330', 'HTTP · 8080', 790, 297],
    ['primary', 'db', 'M210 425V550', 'SQL · 5432', 85, 489],
    ['primary', 'storage', 'M310 425V480H480V550', 'S3 · 9000', 350, 468],
    ['secondary', 'db', 'M700 425V455H290V550', '', 0, 0],
    ['secondary', 'storage', 'M790 425V500H570V550', 'Shared artifacts', 660, 489],
    ['worker', 'storage', 'M700 595H655', '', 0, 0],
    ['worker', 'db', 'M835 640V665H205V640', 'Claim jobs · write results', 410, 681],
    ['ci', 'primary', 'M885 245V265H55V378H100', '', 0, 0],
    ['ci', 'secondary', 'M955 245V310H975V378H940', '', 0, 0],
  ];
  return <div className="architecture-page">
    <header className="page-head"><div className="arch-eyebrow">DEPLOYMENT EXPLORER / GOOGLE CLOUD</div><h1 className="page-title">Inside ModelMint</h1><p className="page-desc">Two application nodes. One shared data plane. Explore how a request moves through the deployment.</p></header>
    <div className="arch-tabs" aria-label="Architecture scenario">{Object.entries(SCENARIOS).map(([id, s]) => <button key={id} aria-pressed={scenario === id} onClick={() => setScenario(id)}>{s.label}</button>)}</div>
    <div className={`arch-explanation ${scenario === 'vm' ? 'warning' : ''}`}><span className="arch-label">{scenario === 'normal' || scenario === 'upload' ? 'DESIGN VIEW' : 'SIMULATED SCENARIO'}</span><p>{mode.text}</p></div>
    <div className="arch-workspace">
      <section className={`arch-canvas-wrap ${expanded ? "expanded" : ""}`} aria-label="Navigable architecture">
        <div className="arch-canvas-bar"><span>Topology <span className="arch-muted">/ us-central1</span></span><div><button aria-pressed={live} title="Send a real readiness request every 2 seconds" onClick={() => setLive(v => !v)}>{live ? "Live on ●" : "Start live"}</button><button aria-pressed={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "Close" : "Expand"}</button><button onClick={() => zoom(-.15)} aria-label="Zoom out">−</button><span className="arch-zoom">{Math.round(camera.zoom * 100)}%</span><button onClick={() => zoom(.15)} aria-label="Zoom in">+</button><button onClick={() => setCamera({ x: 0, y: 0, zoom: 1 })}>Fit</button></div></div>
        <svg ref={svg} className="arch-canvas" viewBox="0 0 1040 700" role="group" tabIndex="0" onKeyDown={e => {
          if (e.target !== e.currentTarget) return;
          const moves = { ArrowLeft: [30, 0], ArrowRight: [-30, 0], ArrowUp: [0, 30], ArrowDown: [0, -30] };
          if (moves[e.key]) { e.preventDefault(); const [x, y] = moves[e.key]; setCamera(c => ({ ...c, x: c.x + x, y: c.y + y })); }
        }} aria-label="Cloud architecture. Select a component for details. Drag background to pan; use zoom controls to magnify." onPointerDown={startDrag} onPointerMove={e => { if (drag.current) { const d = drag.current; setCamera(c => ({ ...c, x: d.cx + (e.clientX - d.x) * d.ratio, y: d.cy + (e.clientY - d.y) * d.ratio })); } }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
          <Symbols />
          <g transform={`translate(${camera.x + 520 * (1 - camera.zoom)} ${camera.y + 350 * (1 - camera.zoom)}) scale(${camera.zoom})`}>
            <rect className="arch-boundary" x="25" y="300" width="990" height="390" rx="18"/><text className="arch-region" x="45" y="320">PRIVATE VPC · modelmint-net</text>
            <rect className="arch-zone" x="45" y="525" width="950" height="128" rx="12"/><text className="arch-region" x="60" y="518">SHARED SERVICES · PHYSICALLY HOSTED ON PRIMARY VM</text>
            {paths.map(([from, to, d, label, x, y]) => { const down = mode.down?.includes(from) || mode.down?.includes(to); return <g key={from + to} className={`arch-link ${from === 'ci' ? 'deploy' : ''} ${down ? 'interrupted' : ''} ${mode.active.includes(from) && mode.active.includes(to) ? 'flow' : ''}`}><path d={d} markerEnd="url(#arch-arrow)"/>{label && <text x={x} y={y}>{label}</text>}</g>; })}
            {events.filter(e => e.instance !== 'unknown' && clock - e.at < 3500).slice(0, 6).map(e => <g className={`arch-live-packet ${e.instance}`} key={e.id} aria-hidden="true"><circle r="6"><animateMotion dur="2.4s" fill="freeze" path={e.instance === 'primary' ? 'M520 105V155V245H430V280H258V330' : 'M520 105V155V245H610V280H782V330'} /></circle></g>)}
            {NODES.map(n => { const down = mode.down?.includes(n.id), degraded = mode.degraded?.includes(n.id); return <g key={n.id} data-node={n.id} role="button" tabIndex="0" aria-label={`${n.name}. ${down ? 'Unavailable in simulation.' : ''} Show details`} aria-pressed={selected === n.id} aria-describedby={hover?.id === n.id ? "arch-component-tooltip" : undefined} onPointerEnter={e => showHover(e, n.id)} onPointerLeave={() => setHover(null)} onFocus={e => showHover(e, n.id)} onBlur={() => setHover(null)} onClick={() => { setSelected(n.id); setHover(null); }} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(n.id); } }} className={`arch-node ${selected === n.id ? 'selected' : ''} ${down ? 'down' : ''} ${degraded ? 'degraded' : ''}`} transform={`translate(${n.x} ${n.y})`}>
              <rect width={n.w} height={n.h} rx="12"/><rect className="arch-icon-bg" x="14" y="20" width="45" height="45" rx="10"/><use href={`#arch-${n.icon}`} x="23" y="29" width="27" height="27" className="arch-icon"/><text className="arch-node-title" x="72" y="35">{n.name}</text><text className="arch-node-sub" x="72" y="56">{n.sub}</text>{(down || degraded) && <text className="arch-node-state" x="72" y="75">{down ? 'UNAVAILABLE · SIMULATED' : 'DATA UNAVAILABLE · SIMULATED'}</text>}
            </g>; })}
          </g>
        </svg>
        {expanded && <aside className="arch-expanded-details" aria-label="Selected component configuration"><ComponentDetails key={node.id} node={node} /></aside>}
        <div className="arch-canvas-footer"><span>{events[0] ? `Last response: ${events[0].method} ${events[0].path} → ${events[0].instance === "unknown" ? "unattributed" : events[0].instance} · ${events[0].status || "network error"}` : "Drag to pan · + / − to zoom · select to inspect"}</span><span><i/> Request & data <i className="deploy"/> Deployment</span></div>
      </section>
      <aside className="arch-inspector" aria-label="Selected component configuration"><ComponentDetails key={node.id} node={node} /></aside>
    </div>
    <section className="arch-live-section">
      <div className="arch-live-heading"><div><div className="arch-label">LIVE · THIS BROWSER</div><h2>Requests as they happen</h2><p>Routes are identified from completed response headers. Moving dots replay those observed routes; simulation tabs do not change real requests.</p></div><div className="arch-live-actions"><button className="arch-sample-button" aria-pressed={live} onClick={() => setLive(v => !v)}>{live ? 'Stop continuous probe' : 'Start continuous probe'}</button><button disabled={probe.busy || live} onClick={sample}>{probe.busy ? `Sampling ${probe.total}/12…` : 'Send 12 requests'}</button></div></div>
      <div className="arch-probe-counts">{['primary', 'secondary', 'unknown'].map(id => <div key={id}><strong>{events.filter(e => e.instance === id).length}</strong><span>{id === 'unknown' ? 'Unattributed' : id}</span></div>)}<div><strong>{events.filter(e => !e.status || e.status >= 400).length}</strong><span>Errors · included in counts</span></div></div>
      <p className="arch-live-scope">{live ? 'Probing /ready every 2 seconds while this tab is visible.' : 'Continuous probe is off. Application fetch requests are observed automatically.'} Last {events.length} responses retained (maximum 60). This is not traffic from all users. No bodies, credentials or query strings are recorded.</p>
      <div className="arch-request-table"><table><thead><tr><th>Completed</th><th>Request</th><th>Responding server</th><th>Status</th><th>To response headers</th></tr></thead><tbody>{events.slice(0, 12).map(e => <tr key={e.id}><td>{new Date(e.at).toLocaleTimeString()}</td><td><code>{e.method} {e.path}</code><small>{e.source}</small></td><td><span className={`arch-server-tag ${e.instance}`}>{e.instance === 'unknown' ? 'Not identified' : e.instance}</span></td><td>{e.status || 'Network error'}</td><td>{e.duration} ms</td></tr>)}</tbody></table>{!events.length && <div className="arch-request-empty">No requests observed yet. Start the probe or use the registry, then return here.</div>}</div>
    </section>
    {hover && createPortal(<div className="arch-tooltip" role="tooltip" id="arch-component-tooltip" style={{ left: hover.x, top: hover.y }}><strong>{NODES.find(n => n.id === hover.id).name}</strong><span className="arch-label">CONFIGURED SNAPSHOT</span><dl>{COMPONENT_CONFIG[hover.id][0].rows.slice(0, 4).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><small>Click for full configuration · Esc to dismiss</small></div>, document.body)}
    <footer className="arch-footnote">Scope: traffic distribution across two zones. Database, artifact storage and validation depend on the primary VM. Loaded model caches and rate limits are local to each application process.</footer>
  </div>;
}
