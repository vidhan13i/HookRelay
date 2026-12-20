import { useEffect, useState } from "react";
import {
  Activity, LayoutDashboard, Radio, Send, Settings, LogOut,
  Plus, Trash2, Power, RefreshCw, X, Webhook, CheckCircle2,
  AlertCircle, Clock, Copy, Menu, ArrowUpRight, Zap,
} from "lucide-react";

import {
  loginUser, registerUser, getEndpoints, createEndpoint,
  updateEndpointStatus, deleteEndpoint, sendEvent,
} from "./services/api";

const initialForm = { name: "", url: "", events: "user.created" };

function App() {
  const [token, setToken] = useState(localStorage.getItem("hookrelay_token"));
  const [page, setPage] = useState("Overview");
  const [endpoints, setEndpoints] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [authMode, setAuthMode] = useState("login");
  const [auth, setAuth] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [createdSecret, setCreatedSecret] = useState("");
  const [eventForm, setEventForm] = useState({
    eventType: "user.created",
    data: '{\n  "userId": "12345",\n  "name": "Test User"\n}',
  });

  const loadEndpoints = async () => {
    try {
      setLoading(true);
      const response = await getEndpoints();
      const data = response.data;
      setEndpoints(data.endpoints || data.data?.endpoints || []);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load endpoints.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) loadEndpoints();
  }, [token]);

  const handleAuth = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const response = authMode === "login"
        ? await loginUser({ email: auth.email, password: auth.password })
        : await registerUser(auth);

      const newToken = response.data.token || response.data.accessToken;
      if (!newToken) throw new Error("No token received from the server.");

      localStorage.setItem("hookrelay_token", newToken);
      setToken(newToken);
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Authentication failed.");
    }
  };

  const logout = () => {
    localStorage.removeItem("hookrelay_token");
    setToken(null);
    setEndpoints([]);
  };

  const handleCreateEndpoint = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const response = await createEndpoint({
        name: form.name,
        url: form.url,
        events: form.events.split(",").map((item) => item.trim()).filter(Boolean),
      });

      const endpoint = response.data.endpoint;
      if (endpoint?.secret) setCreatedSecret(endpoint.secret);
      setNotice("Endpoint created successfully.");
      setForm(initialForm);
      setModal(false);
      await loadEndpoints();
    } catch (err) {
      setError(err.response?.data?.message || "Could not create endpoint.");
    }
  };

  const toggleEndpoint = async (endpoint) => {
    try {
      await updateEndpointStatus(endpoint._id || endpoint.id, !endpoint.isActive);
      setNotice("Endpoint status updated.");
      await loadEndpoints();
    } catch (err) {
      setError(err.response?.data?.message || "Could not update endpoint.");
    }
  };

  const removeEndpoint = async (endpoint) => {
    if (!window.confirm(`Delete endpoint "${endpoint.name}"?`)) return;
    try {
      await deleteEndpoint(endpoint._id || endpoint.id);
      setNotice("Endpoint deleted.");
      await loadEndpoints();
    } catch (err) {
      setError(err.response?.data?.message || "Could not delete endpoint.");
    }
  };

  const handleSendEvent = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const data = JSON.parse(eventForm.data);
      const response = await sendEvent({ eventType: eventForm.eventType, data });
      setNotice(
        `Event accepted. ${response.data.matchedEndpoints ?? 0} endpoint(s) matched; ${response.data.jobsCreated ?? 0} delivery job(s) created.`
      );
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Could not send event.");
    }
  };

  const activeCount = endpoints.filter((ep) => ep.isActive).length;

  if (!token) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="brand"><div className="brand-icon"><Webhook /></div> HookRelay</div>
          <p className="muted">Reliable webhook delivery infrastructure</p>
          <h1>{authMode === "login" ? "Welcome back" : "Create your account"}</h1>
          <p className="muted">
            {authMode === "login" ? "Sign in to manage your webhooks." : "Start managing your webhook endpoints."}
          </p>
          <form onSubmit={handleAuth} className="form-stack">
            {authMode === "register" && (
              <label>Name<input required value={auth.name} onChange={(e) => setAuth({ ...auth, name: e.target.value })} placeholder="Your name" /></label>
            )}
            <label>Email<input required type="email" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} placeholder="you@example.com" /></label>
            <label>Password<input required type="password" value={auth.password} onChange={(e) => setAuth({ ...auth, password: e.target.value })} placeholder="Your password" /></label>
            {error && <div className="alert error">{error}</div>}
            <button className="primary full" type="submit">
              {authMode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>
          <p className="switch-auth">
            {authMode === "login" ? "New to HookRelay?" : "Already have an account?"}
            <button onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setError(""); }}>
              {authMode === "login" ? "Create account" : "Sign in"}
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-icon"><Webhook /></div> HookRelay</div>
        <div className="workspace-label">WORKSPACE</div>
        <nav>
          {[
            ["Overview", LayoutDashboard],
            ["Endpoints", Radio],
            ["Send Event", Send],
            ["Deliveries", Activity],
            ["Settings", Settings],
          ].map(([name, Icon]) => (
            <button key={name} className={`nav-item ${page === name ? "selected" : ""}`} onClick={() => setPage(name)}>
              <Icon size={18} /> {name}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="online"><span /> API Gateway connected locally</div>
          <button className="nav-item logout" onClick={logout}><LogOut size={18} /> Sign out</button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div><span className="muted">Workspace / </span>{page}</div>
          <div className="topbar-right"><span className="status-dot" /> Development environment</div>
        </header>

        <div className="content">
          {error && <div className="alert error"><AlertCircle size={17} /> {error}<button onClick={() => setError("")}><X size={16}/></button></div>}
          {notice && <div className="alert success"><CheckCircle2 size={17}/>{notice}<button onClick={() => setNotice("")}><X size={16}/></button></div>}

          {page === "Overview" && (
            <>
              <div className="page-heading">
                <div><div className="eyebrow">YOUR WORKSPACE</div><h1>Overview</h1><p className="muted">Monitor your webhook infrastructure.</p></div>
                <button className="primary" onClick={() => setModal(true)}><Plus size={17}/> New endpoint</button>
              </div>
              <div className="stats-grid">
                <Stat icon={Webhook} label="Total endpoints" value={endpoints.length} detail="Registered endpoints"/>
                <Stat icon={CheckCircle2} label="Active endpoints" value={activeCount} detail="Currently enabled"/>
                <Stat icon={Activity} label="Events received" value="—" detail="Event history API pending"/>
                <Stat icon={Zap} label="Deliveries" value="—" detail="Delivery history API pending"/>
              </div>
              <div className="panel">
                <div className="panel-heading"><div><h2>Recent endpoints</h2><p className="muted">Your registered webhook destinations</p></div><button className="secondary" onClick={() => setPage("Endpoints")}>View all <ArrowUpRight size={15}/></button></div>
                <EndpointTable endpoints={endpoints.slice(0, 5)} loading={loading} onToggle={toggleEndpoint} onDelete={removeEndpoint}/>
              </div>
              <div className="info-banner"><Zap size={20}/><div><strong>Ready to send your first event?</strong><p>Create an endpoint, subscribe it to an event type, and send a test event.</p></div><button className="secondary" onClick={() => setPage("Send Event")}>Send event <ArrowUpRight size={15}/></button></div>
            </>
          )}

          {page === "Endpoints" && (
            <>
              <div className="page-heading"><div><div className="eyebrow">DESTINATIONS</div><h1>Endpoints</h1><p className="muted">Manage your webhook destinations and subscriptions.</p></div><button className="primary" onClick={() => setModal(true)}><Plus size={17}/> Create endpoint</button></div>
              <div className="panel"><EndpointTable endpoints={endpoints} loading={loading} onToggle={toggleEndpoint} onDelete={removeEndpoint}/></div>
            </>
          )}

          {page === "Send Event" && (
            <>
              <div className="page-heading"><div><div className="eyebrow">EVENT INGESTION</div><h1>Send an event</h1><p className="muted">Publish an event to all matching active endpoints.</p></div></div>
              <div className="panel form-panel">
                <form className="form-stack" onSubmit={handleSendEvent}>
                  <label>Event type<input required value={eventForm.eventType} onChange={(e) => setEventForm({...eventForm, eventType:e.target.value})} placeholder="user.created"/></label>
                  <label>Event payload<textarea rows="9" value={eventForm.data} onChange={(e) => setEventForm({...eventForm, data:e.target.value})}/></label>
                  <div className="muted small">Payload must be valid JSON. Only active endpoints subscribed to this event type receive it.</div>
                  <button className="primary" type="submit"><Send size={16}/> Publish event</button>
                </form>
              </div>
            </>
          )}

          {page === "Deliveries" && (
            <>
              <div className="page-heading"><div><div className="eyebrow">OBSERVABILITY</div><h1>Deliveries</h1><p className="muted">Monitor webhook attempts and retry activity.</p></div></div>
              <div className="empty-state"><Clock size={32}/><h2>Delivery history API not connected yet</h2><p>Worker delivery processing is implemented. We'll add a read API for attempts, retry schedules and dead-letter jobs next.</p></div>
            </>
          )}

          {page === "Settings" && (
            <>
              <div className="page-heading"><div><div className="eyebrow">PREFERENCES</div><h1>Settings</h1><p className="muted">Your local development configuration.</p></div></div>
              <div className="panel settings-panel"><h2>API connection</h2><p className="muted">Gateway base URL</p><code>http://localhost:4000/api</code><p className="muted">Authentication is managed using a JWT stored in this browser.</p><button className="secondary" onClick={loadEndpoints}><RefreshCw size={16}/> Refresh connection</button></div>
            </>
          )}
        </div>
      </main>

      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading"><div><h2>Create endpoint</h2><p className="muted">Register a destination to receive events.</p></div><button className="icon-button" onClick={() => setModal(false)}><X/></button></div>
            <form className="form-stack" onSubmit={handleCreateEndpoint}>
              <label>Endpoint name<input required value={form.name} onChange={(e) => setForm({...form,name:e.target.value})} placeholder="My webhook"/></label>
              <label>Destination URL<input required type="url" value={form.url} onChange={(e) => setForm({...form,url:e.target.value})} placeholder="https://example.com/webhooks"/></label>
              <label>Subscribed events<input required value={form.events} onChange={(e) => setForm({...form,events:e.target.value})} placeholder="user.created, payment.success"/></label>
              <p className="muted small">Separate multiple event types with commas.</p>
              <button className="primary full" type="submit">Create endpoint</button>
            </form>
          </div>
        </div>
      )}

      {createdSecret && (
        <div className="modal-backdrop" onClick={() => setCreatedSecret("")}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-heading"><h2>Endpoint created</h2><button className="icon-button" onClick={() => setCreatedSecret("")}><X/></button></div>
            <div className="alert success">Copy your signing secret now. It may not be shown again.</div>
            <code className="secret">{createdSecret}</code>
            <button className="primary full" onClick={() => {navigator.clipboard.writeText(createdSecret);setCreatedSecret("");}}> <Copy size={16}/> Copy secret and close</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({icon: Icon,label,value,detail}) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><Icon size={19}/></div><div className="stat-value">{value}</div><div className="muted small">{detail}</div></div>;
}

function EndpointTable({endpoints,loading,onToggle,onDelete}) {
  if (loading) return <div className="empty-state">Loading endpoints…</div>;
  if (!endpoints.length) return <div className="empty-state"><Webhook size={30}/><h2>No endpoints yet</h2><p>Create your first endpoint to start receiving webhook events.</p></div>;
  return (
    <div className="table-wrap"><table><thead><tr><th>ENDPOINT</th><th>URL</th><th>EVENTS</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
      <tbody>{endpoints.map((ep) => <tr key={ep._id || ep.id}>
        <td><strong>{ep.name}</strong><div className="muted tiny">{String(ep._id || ep.id).slice(-8)}</div></td>
        <td className="url-cell">{ep.url}</td>
        <td><div className="event-tags">{(ep.events || []).slice(0,2).map((event) => <span key={event}>{event}</span>)}{ep.events?.length > 2 && <span>+{ep.events.length-2}</span>}</div></td>
        <td><span className={`pill ${ep.isActive ? "active" : "inactive"}`}>{ep.isActive ? "Active" : "Inactive"}</span></td>
        <td><div className="actions"><button title="Toggle status" onClick={() => onToggle(ep)}><Power size={16}/></button><button title="Delete endpoint" onClick={() => onDelete(ep)}><Trash2 size={16}/></button></div></td>
      </tr>)}</tbody>
    </table></div>
  );
}

export default App;