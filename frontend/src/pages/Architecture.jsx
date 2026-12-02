import { useEffect, useRef, useState } from "react";
import { getArchitecture, revealClusterToken } from "../api/client.js";
import "./Architecture.css";

const peerLabels = {
  online: "Online · authenticated",
  offline: "Offline",
  unverified: "Reachable · token unverified",
  token_mismatch: "Token rejected",
  not_configured: "Not configured",
};

function Node({ title, role, state, address, online = false, eventId, entering = false, children }) {
  return (
    <section className={`architecture-node ${online ? "is-online" : ""} ${entering ? "architecture-join" : ""}`}>
      {eventId && <div key={eventId} className="architecture-owner-pulse" aria-hidden="true" />}
      <div className="architecture-role">{role}</div>
      <h2>{title}</h2>
      <div className="architecture-state"><span />{state}</div>
      {address && <code className="architecture-address">{address}</code>}
      {children}
    </section>
  );
}

function Link({ label, eventId, inactive = false }) {
  return (
    <div className={`architecture-link ${inactive ? "is-inactive" : ""}`}>
      <span>{label}</span>
      <div className="architecture-wire">
        {eventId && <i key={eventId} aria-hidden="true" />}
      </div>
    </div>
  );
}

export default function Architecture({ onOpenKeys }) {
  const [topology, setTopology] = useState(null);
  const [error, setError] = useState(null);
  const [pulses, setPulses] = useState({});
  const [token, setToken] = useState("");
  const [tokenStatus, setTokenStatus] = useState("");
  const [revealing, setRevealing] = useState(false);
  const lastEvent = useRef(null);
  const tokenRequest = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const next = await getArchitecture(controller.signal);
        if (controller.signal.aborted) return;
        const event = next.activity[0];
        if (event && lastEvent.current !== null && event.id !== lastEvent.current) {
          const newPulses = { client: event.id };
          for (const item of next.activity) {
            if (item.id === lastEvent.current) break;
            newPulses[item.node] ??= item.id;
          }
          setPulses(newPulses);
        }
        lastEvent.current = event?.id ?? "";
        setTopology(next);
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err);
        tokenRequest.current?.abort();
        setToken("");
        setRevealing(false);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
      }
    }
    poll();
    return () => {
      controller.abort();
      tokenRequest.current?.abort();
      clearTimeout(timer);
    };
  }, []);

  async function showToken() {
    const controller = new AbortController();
    tokenRequest.current = controller;
    setRevealing(true);
    setTokenStatus("");
    try {
      const data = await revealClusterToken(controller.signal);
      if (!controller.signal.aborted) setToken(data.token);
    } catch (err) {
      if (!controller.signal.aborted) setTokenStatus(err.status === 403 ? "An admin key is required to reveal the token." : err.message);
    } finally {
      if (tokenRequest.current === controller && !controller.signal.aborted) setRevealing(false);
    }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(token);
      setTokenStatus("Token copied.");
    } catch {
      setTokenStatus("Select the token and copy it manually.");
    }
  }

  const denied = error && (error.status === 401 || error.status === 403);
  const secondary = topology?.secondary;
  const hasPeer = secondary && secondary.status !== "not_configured";
  const peerOnline = secondary?.status === "online";
  const peerReachable = peerOnline || secondary?.status === "unverified";
  const database = topology?.database;
  const dbLabel = { sqlite: "SQLite", postgresql: "PostgreSQL" }[database?.type] ?? database?.type;

  return (
    <div className="architecture">
      <h1 className="page-title">Architecture</h1>
      <p className="architecture-lead">See where models live and which server handles predictions.</p>
      {error && (
        <div className="architecture-notice" role="status">
          {denied ? error.message : topology ? "Primary disconnected. Showing last known state." : "Could not reach the primary. Retrying…"}
          {denied && <button className="btn secondary" onClick={onOpenKeys}>Open API Keys</button>}
        </div>
      )}
      {!topology && !error && <p role="status">Checking the cluster…</p>}
      {topology && !denied && (
        <>
          <div className="architecture-map">
            <div className="architecture-route">
              <Node title="Client" role="Dashboard" state="This browser" address={window.location.origin} online />
              <Link label="Requests" eventId={pulses.client} inactive={!!error} />
              <Node title="Server A" role="Primary · required" state={error ? "Disconnected" : "Online"} address={topology.primary.url ?? window.location.origin} online={!error} eventId={pulses.owner} />
              {hasPeer && (
                <>
                  <Link label="Inference" eventId={pulses.peer} inactive={!peerReachable || !!error} />
                  <Node key={secondary.status} entering={peerReachable} title="Server B" role="Secondary · optional" state={error ? "Last seen: " + peerLabels[secondary.status] : peerLabels[secondary.status]} address={secondary.url} online={peerReachable && !error}>Local model cache</Node>
                </>
              )}
            </div>
            <div className="architecture-storage">
              <Node title={dbLabel} role={database.type === "sqlite" ? "Database · on Server A" : "Primary database"} state={error ? "Last known state" : database.online ? "Connected" : "Unavailable"} online={database.online && !error}>
                {database.models !== null && `${database.models} registered models`}
              </Node>
              <Node title="Model artifacts" role="Storage" state={topology.primary.storage === "local" ? "Local to Server A" : topology.primary.storage}>
                {hasPeer ? "B downloads and caches files as needed." : "A serves and validates models locally."}
              </Node>
            </div>
          </div>

          <div className="architecture-panels">
            <section className="architecture-panel">
              <h2>Peer setup</h2>
              <dl>
                <dt>Secondary</dt><dd>{peerLabels[secondary.status]}</dd>
                <dt>Token</dt><dd>{topology.token_configured ? peerOnline ? "Verified by Server B" : "Configured on Server A" : "Not configured"}</dd>
                <dt>Last check</dt><dd>{new Date(topology.checked_at).toLocaleTimeString()}</dd>
              </dl>
              {topology.token_configured && !error && (
                token ? (
                  <div className="architecture-token">
                    <input aria-label="Cluster token" value={token} readOnly onFocus={event => event.target.select()} />
                    {navigator.clipboard && <button className="btn secondary" onClick={copyToken}>Copy</button>}
                    <button className="btn secondary" onClick={() => { setToken(""); setTokenStatus(""); }}>Hide</button>
                  </div>
                ) : <button className="btn secondary" onClick={showToken} disabled={revealing}>{revealing ? "Checking…" : "Reveal token (admin)"}</button>
              )}
              {tokenStatus && <p role="status">{tokenStatus}</p>}
            </section>
            <section className="architecture-panel">
              <h2>Prediction activity</h2>
              {topology.activity.length ? (
                <ul className="architecture-activity">
                  {topology.activity.map(event => (
                    <li key={event.id}>
                      <time dateTime={event.at}>{new Date(event.at).toLocaleTimeString()}</time>
                      <span>{event.model}{event.instances > 1 && ` ×${event.instances}`}</span>
                      <strong>{event.node === "peer" ? "Server B" : "Server A"}</strong>
                      <small>{event.latency_ms} ms</small>
                    </li>
                  ))}
                </ul>
              ) : <p>Send a prediction from a model’s detail page or from another laptop to see it here.</p>}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
