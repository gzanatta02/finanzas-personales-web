import { createClient } from "@supabase/supabase-js";
import { config } from "./runtime-config.js";
import { normalizeSnapshot } from "./snapshot.js";

const bridge = window.financeApp;
const { app, editor, esc, panel } = bridge;
const redirectTo = config.publicUrl;
const recovering = new URLSearchParams(location.hash.slice(1)).get("type") === "recovery";
const client = createClient(config.supabaseUrl, config.publishableKey, {
  auth:{ flowType:"implicit", persistSession:true, autoRefreshToken:true, detectSessionInUrl:true }
});

const errors = {
  ACCOUNT_SUSPENDED:"Esta cuenta está suspendida.",
  CONFIRM_EMAIL:"Confirmá tu correo para entrar.",
  STALE_SPACE:"Hubo cambios desde otro dispositivo. Se cargó la última versión. Revisá los movimientos antes de volver a ingresar el cambio.",
  SPACE_ACCESS_DENIED:"Ya no tenés acceso a ese espacio.",
  ADMIN_REQUIRED:"Tu cuenta no tiene acceso al panel de administración.",
  ADMIN_PROTECTED:"Las cuentas administradoras se gestionan desde Supabase.",
  INVITE_UNAVAILABLE:"La invitación ya no está disponible.",
  INVALID_EMAIL:"Escribí un correo válido.",
  INVALID_SNAPSHOT:"El espacio supera el tamaño disponible o contiene datos inválidos.",
  invalid_credentials:"Revisá el correo y la contraseña.",
  email_not_confirmed:"Todavía falta confirmar el correo.",
  over_email_send_rate_limit:"Esperá unos minutos antes de solicitar otro correo."
};
function describe(error) {
  return errors[error?.message] ?? errors[error?.code] ??
    "No se pudo completar la operación. Revisá la conexión e intentá de nuevo.";
}
async function rpc(name, args = {}) {
  const {data,error} = await client.rpc(name,args);
  if (error) throw error;
  return data;
}
function checkAuth(result) {
  if (result.error) throw result.error;
  return result.data;
}
const button = (label, action, id = "", extra = "") =>
  '<button type="button" class="btn ' + extra + '" data-portal="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button>';
const textField = (label, name, type, options = "") =>
  '<label>' + esc(label) + '<input required name="' + name + '" type="' + type + '" ' + options + '></label>';

let portal = null;
let session = null;
let activeId = "";
let screen = "loading";
let tool = "";
let notice = "";
let busy = false;
let refreshing = false;
let writeEpoch = 0;
let generation = 0;
let shareDetails = null;
let adminUsers = [];
let adminOffset = 0;

function activeZone() {
  return portal?.spaces.find(zone => zone.id === activeId);
}
function loadSelected(id) {
  const zone = portal?.spaces.find(item => item.id === id) ?? portal?.spaces[0];
  activeId = zone?.id ?? "";
  bridge.setSpace(portal?.spaces ?? [],zone ? {...zone,snapshot:normalizeSnapshot(zone.snapshot)} : null);
}
async function readPortal(preferredId = activeId) {
  const result = await rpc("finance_portal");
  portal = result;
  loadSelected(preferredId);
}
async function startSession(nextSession) {
  const token = ++generation;
  session = nextSession;
  tool = "";
  activeId = "";
  portal = null;
  shareDetails = null;
  bridge.setSpace([],null);
  if (!session) {
    screen = "login";
    bridge.render();
    return;
  }
  screen = "loading";
  bridge.render();
  try {
    const result = await rpc("finance_portal");
    if (generation !== token) return;
    portal = result;
    loadSelected();
    screen = "ready";
    notice = "";
    bridge.showDashboard();
  } catch (error) {
    if (generation !== token) return;
    notice = describe(error);
    screen = "blocked";
  }
  bridge.render();
}
function status(text = notice) {
  return '<p class="auth-status" role="status">' + esc(text) + '</p>';
}
function authMarkup() {
  if (screen === "loading") return '<section class="panel auth-panel"><p>Cargando el portal…</p></section>';
  if (screen === "blocked") return '<section class="panel auth-panel"><h1>Acceso a Finanzas personales</h1>' +
    status() + '<div class="actions">' + button("Reintentar","retry") + button("Cerrar sesión","logout") + '</div></section>';
  const titles = {login:"Ingresá a tu cuenta",signup:"Creá tu cuenta",forgot:"Recuperá tu contraseña",recovery:"Elegí una contraseña nueva"};
  const submit = {login:"Ingresar",signup:"Crear cuenta",forgot:"Enviar enlace",recovery:"Guardar contraseña"};
  const email = screen === "recovery" ? "" : textField("Correo electrónico","email","email",'autocomplete="email" maxlength="254"');
  const password = screen === "forgot" ? "" : textField("Contraseña","password","password",
    screen === "login" ? 'autocomplete="current-password"' : 'autocomplete="new-password" minlength="8"');
  const options = screen === "login" ? button("Crear cuenta","signup") + button("Olvidé mi contraseña","forgot") :
    button(screen === "recovery" ? "Cancelar y cerrar sesión" : "Volver al ingreso",screen === "recovery" ? "logout" : "login");
  return '<section class="panel auth-panel"><h1>' + titles[screen] + '</h1><form data-portal-form="' +
    screen + '">' + email + password + '<button class="btn primary">' + submit[screen] +
    '</button>' + status() + '</form><div class="actions">' + options + '</div></section>';
}
function toolbar(spaces) {
  const zone = activeZone();
  return '<div class="sync-tools"><label>Espacio<select id="space">' + spaces + '</select></label>' +
    '<div class="actions">' + button("+ Espacio compartido","create") +
    (zone?.shared ? button("Integrantes","sharing") : "") +
    button("Invitaciones" + (portal.invites.length ? " (" + portal.invites.length + ")" : ""),"invitations") +
    (portal.admin ? button("Administración","admin") : "") +
    button("Actualizar","refresh") + button("Salir","logout") + '</div></div>' +
    (notice ? '<p class="notice sync-banner" role="status">' + esc(notice) + '</p>' : "");
}
function toolsHeader(title, subtitle = "") {
  return '<header class="header"><div><h1>' + esc(title) + '</h1><p class="secondary">' + esc(subtitle) +
    '</p></div>' + button("Volver","back") + '</header>' +
    (notice ? '<p class="notice sync-banner" role="status">' + esc(notice) + '</p>' : "");
}
function showInvitations() {
  const rows = portal.invites.map(invite => '<div class="row"><div><strong>' + esc(invite.name) +
    '</strong><small>De ' + esc(invite.from) + '</small></div><div class="actions">' +
    button("Aceptar","accept",invite.id,"primary") + button("Rechazar","decline",invite.id) + '</div></div>').join("");
  return toolsHeader("Invitaciones") + panel("Pendientes",rows || '<p>No tenés invitaciones pendientes.</p>');
}
function showSharing() {
  const zone = activeZone();
  if (!zone?.shared) return toolsHeader("Integrantes") + panel("Espacio",'<p>Elegí un espacio compartido.</p>');
  if (!zone.owner) return toolsHeader(zone.name) + panel("Mi acceso",
    '<p class="note">Podés editar el presupuesto y las metas de este espacio.</p>' + button("Salir del espacio","leave",zone.id,"danger"));
  const members = (shareDetails?.members ?? []).map(member => '<div class="row"><span>' + esc(member.email) +
    '</span>' + button("Quitar acceso","remove-member",member.id,"danger") + '</div>').join("");
  const invites = (shareDetails?.invites ?? []).map(invite => '<div class="row"><span>' + esc(invite.email) +
    '</span>' + button("Cancelar invitación","revoke-invite",invite.id) + '</div>').join("");
  const inviteForm = '<form class="account-tools" data-portal-form="invite">' +
    textField("Correo de la persona","recipient","email",'maxlength="254"') +
    '<div><button class="btn primary">Invitar</button></div><p class="secondary">La invitación aparecerá al ingresar con ese correo.</p></form>';
  return toolsHeader(zone.name,"Integrantes e invitaciones") + panel("Invitar a alguien",inviteForm) +
    panel("Integrantes",members || '<p>Por ahora, solo vos.</p>') +
    panel("Invitaciones pendientes",invites || '<p>No hay invitaciones pendientes.</p>');
}
function showAdmin() {
  const rows = adminUsers.map(user => {
    const state = user.suspended ? "Suspendida" : user.confirmed ? "Activa" : "Correo sin confirmar";
    const toggle = user.admin ? "" : button(user.suspended ? "Reactivar" : "Suspender",
      user.suspended ? "unsuspend" : "suspend",user.id,user.suspended ? "" : "danger");
    return '<div class="row"><div><strong>' + esc(user.email) + '</strong><small>' + state +
      (user.admin ? " · Administración" : "") + '</small></div><div class="actions">' +
      (user.email ? button("Enviar recuperación","admin-reset",user.id) : "") + toggle + '</div></div>';
  }).join("");
  return toolsHeader("Administración","Cuentas de usuario y recuperación de contraseña.") +
    panel("Usuarios",rows || '<p>No hay usuarios en esta página.</p>',
      '<div class="actions">' + (adminOffset ? button("Anterior","admin-prev") : "") +
      (adminUsers.length === 50 ? button("Siguiente","admin-next") : "") + '</div>');
}
function renderScreen() {
  bridge.lock(screen !== "ready");
  if (screen !== "ready") {
    app.innerHTML = authMarkup();
    return true;
  }
  const pages = {invitations:showInvitations,sharing:showSharing,admin:showAdmin,
    create:() => toolsHeader("Nuevo espacio compartido") + panel("Datos del espacio",
      '<form class="account-tools" data-portal-form="create">' + textField("Nombre","name","text",'maxlength="60"') +
      '<div><button class="btn primary">Crear espacio</button></div></form>')};
  if (pages[tool]) {
    app.innerHTML = pages[tool]();
    return true;
  }
  return false;
}
async function save(spaceId, state) {
  if (busy || !activeZone() || activeId !== spaceId) return false;
  busy = true;
  ++writeEpoch;
  const zone = activeZone();
  const snapshot = normalizeSnapshot(state);
  try {
    const nextRevision = await rpc("finance_save", {
      space_id:zone.id,expected_revision:zone.revision,body:snapshot
    });
    zone.snapshot = snapshot;
    zone.revision = nextRevision;
    notice = "";
    return true;
  } catch (error) {
    const message = describe(error);
    try {
      await readPortal();
    } catch (refreshError) {
      loadSelected(activeId);
      if (refreshError?.message === "ACCOUNT_SUSPENDED" || refreshError?.message === "CONFIRM_EMAIL") {
        portal = null;
        bridge.setSpace([],null);
        screen = "blocked";
      }
    }
    notice = message;
    if (editor.open) editor.close();
    return false;
  } finally {
    busy = false;
    bridge.render();
  }
}
bridge.connect({
  renderScreen,toolbar,save,
  select(id) { if (!busy) loadSelected(id); },
  leaveTools() { tool = ""; }
});

async function authSubmit(action, values) {
  const email = values.email?.trim();
  if (action === "login") {
    const result = checkAuth(await client.auth.signInWithPassword({email,password:values.password}));
    await startSession(result.session);
  } else if (action === "signup") {
    checkAuth(await client.auth.signUp({email,password:values.password,options:{emailRedirectTo:redirectTo}}));
    screen = "login";
    notice = "Revisá tu correo para confirmar el registro.";
  } else if (action === "forgot") {
    checkAuth(await client.auth.resetPasswordForEmail(email,{redirectTo}));
    screen = "login";
    notice = "Si el correo está registrado, vas a recibir un enlace de recuperación.";
  } else if (action === "recovery") {
    checkAuth(await client.auth.updateUser({password:values.password}));
    await client.auth.signOut();
    await startSession(null);
    notice = "Contraseña actualizada. Ya podés ingresar.";
  }
}
async function toolSubmit(action, values) {
  if (action === "create") {
    const id = await rpc("finance_create_space",{space_name:values.name.trim()});
    await readPortal(id);
    tool = "sharing";
    shareDetails = await rpc("finance_share_details",{space_id:id});
  } else if (action === "invite") {
    await rpc("finance_invite",{space_id:activeId,recipient:values.recipient.trim()});
    shareDetails = await rpc("finance_share_details",{space_id:activeId});
    notice = "Invitación registrada.";
  }
}
async function clicked(action,id) {
  if (["login","signup","forgot"].includes(action)) {
    screen = action;
  } else if (action === "logout") {
    checkAuth(await client.auth.signOut({scope:"local"}));
    await startSession(null);
  } else if (action === "retry") {
    await startSession(session);
  } else if (action === "refresh") {
    await readPortal();
  } else if (action === "back") {
    tool = "";
  } else if (action === "create" || action === "invitations") {
    if (action === "invitations") await readPortal();
    tool = action;
  } else if (action === "sharing") {
    shareDetails = activeZone()?.owner ? await rpc("finance_share_details",{space_id:activeId}) : null;
    tool = action;
  } else if (action === "accept" || action === "decline") {
    const joined = await rpc("finance_answer_invite",{invite_id:id,accept_invite:action === "accept"});
    await readPortal(joined ?? activeId);
    if (joined) tool = "";
  } else if (["remove-member","revoke-invite","leave"].includes(action)) {
    if (action === "leave" && !window.confirm("¿Salir de este espacio compartido?")) return;
    await rpc("finance_revoke",{space_id:activeId,entry_id:action === "leave" ? session.user.id : id,
      is_invite:action === "revoke-invite"});
    if (action === "leave") {
      await readPortal();
      tool = "";
    } else {
      shareDetails = await rpc("finance_share_details",{space_id:activeId});
    }
  } else if (["admin","admin-prev","admin-next","suspend","unsuspend","admin-reset"].includes(action)) {
    if (!portal.admin) return;
    if (action === "admin-reset") {
      const user = adminUsers.find(item => item.id === id);
      if (user?.email) {
        checkAuth(await client.auth.resetPasswordForEmail(user.email,{redirectTo}));
        notice = "Se solicitó el correo de recuperación.";
      }
    } else {
      if (action === "suspend" || action === "unsuspend") {
        await rpc("finance_admin_suspend",{target_id:id,should_suspend:action === "suspend"});
      }
      const nextOffset = action === "admin" ? 0 : Math.max(0,adminOffset +
        (action === "admin-prev" ? -50 : action === "admin-next" ? 50 : 0));
      adminUsers = await rpc("finance_admin_users",{offset_rows:nextOffset});
      adminOffset = nextOffset;
      tool = "admin";
    }
  }
}
async function run(action, control) {
  if (busy) return;
  busy = true;
  ++writeEpoch;
  app.inert = true;
  control.disabled = true;
  notice = "";
  try {
    await action();
  } catch (error) {
    notice = describe(error);
    if (error?.message === "ACCOUNT_SUSPENDED") {
      screen = "blocked";
      portal = null;
      bridge.setSpace([],null);
    }
  } finally {
    busy = false;
    app.inert = false;
    control.disabled = false;
    bridge.render();
  }
}
app.addEventListener("click",event => {
  const control = event.target.closest("[data-portal]");
  if (control) void run(() => clicked(control.dataset.portal,control.dataset.id),control);
});
app.addEventListener("submit",event => {
  const action = event.target.dataset.portalForm;
  if (!action) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target));
  const submit = ["create","invite"].includes(action) ? toolSubmit : authSubmit;
  void run(() => submit(action,values),event.submitter ?? event.target.querySelector("button"));
});
client.auth.onAuthStateChange((event,nextSession) => {
  if (event === "PASSWORD_RECOVERY") {
    ++generation;
    session = nextSession;
    portal = null;
    bridge.setSpace([],null);
    screen = "recovery";
    notice = "";
    bridge.render();
  } else if (event === "TOKEN_REFRESHED" && session?.user.id === nextSession?.user.id) {
    session = nextSession;
  } else if (event === "SIGNED_OUT" && !busy) {
    queueMicrotask(() => { void startSession(null); });
  }
});

async function boot() {
  try {
    const initial = checkAuth(await client.auth.getSession()).session;
    if (screen === "recovery") return;
    if (recovering && initial) {
      session = initial;
      screen = "recovery";
      bridge.render();
    } else {
      await startSession(initial);
    }
  } catch (error) {
    notice = describe(error);
    screen = "login";
    bridge.render();
  }
}
void boot();

async function backgroundRefresh() {
  if (refreshing || busy || tool || screen !== "ready" || editor.open || document.hidden) return;
  refreshing = true;
  const epoch = writeEpoch;
  try {
    const current = await rpc("finance_portal");
    if (screen !== "ready" || busy || tool || epoch !== writeEpoch) return;
    const changed = JSON.stringify(current) !== JSON.stringify(portal);
    if (changed && !editor.open) {
      portal = current;
      loadSelected(activeId);
      bridge.render();
    }
  } catch (error) {
    if (epoch === writeEpoch && error?.message === "ACCOUNT_SUSPENDED") {
      screen = "blocked";
      notice = describe(error);
      portal = null;
      bridge.setSpace([],null);
      bridge.render();
    }
  } finally {
    refreshing = false;
  }
}
window.addEventListener("focus",() => { void backgroundRefresh(); });
window.setInterval(() => { void backgroundRefresh(); },25000);
