/**
 * ADK Media Studio API — Cloudflare Workers + D1
 * First production foundation: admin bootstrap, sessions, protected CRUD, audit log.
 * Social publishing is intentionally not exposed until OAuth and platform approvals exist.
 */
const SESSION_DAYS = 7;
const PBKDF2_ITERATIONS = 100000;
const MAX_BODY_BYTES = 1024 * 1024;

const RESOURCES = {
  clients: {
    table: "clients",
    fields: ["name","business_name","sector","contact_name","email","phone","website","instagram_handle","facebook_url","tiktok_handle","coverage","audience","services","differentiator","goal","tone","cta","notes","status"],
    required: ["name"]
  },
  social_accounts: {
    table: "social_accounts",
    fields: ["client_id","platform","account_name","platform_account_id","client_business_id","meta_config_id"],
    required: ["client_id","platform"]
  },
  prospects: {
    table: "prospects",
    fields: ["name","contact","channel","service","stage","follow_up_at","estimated_value","notes"],
    required: ["name"]
  },
  services: {
    table: "services",
    fields: ["client_id","name","description","price_amount","currency","billing_period","status","starts_on","ends_on"],
    required: ["name"]
  },
  content: {
    table: "content_items",
    fields: ["client_id","title","format","objective","script","caption","cta","visuals","hashtags","platform_targets","status","scheduled_at","published_at","external_post_ids"],
    required: ["title"]
  },
  ideas: {
    table: "ideas",
    fields: ["client_id","title","niche","format","hook","description","status"],
    required: ["title"]
  },
  results: {
    table: "analytics_snapshots",
    fields: ["client_id","campaign_id","platform","period_start","period_end","reach","impressions","engagement","followers_gained","clicks","leads","conversions","spend_amount","currency","source"],
    required: ["client_id","period_start","period_end"]
  },
  tasks: {
    table: "tasks",
    fields: ["client_id","content_id","title","description","due_at","priority","status"],
    required: ["title"]
  },
  campaigns: {
    table: "campaigns",
    fields: ["client_id","name","objective","channel","starts_on","ends_on","budget_amount","currency","status","notes"],
    required: ["name"]
  },
  leads: {
    table: "leads",
    fields: ["client_id","campaign_id","name","contact","source","stage","estimated_value","notes"],
    required: ["client_id"]
  },
  invoices: {
    table: "invoices",
    fields: ["client_id","invoice_number","description","amount","currency","issued_on","due_on","status"],
    required: ["invoice_number","amount","issued_on"]
  },
  payments: {
    table: "payments",
    fields: ["invoice_id","client_id","amount","currency","paid_at","method","reference","notes"],
    required: ["amount","paid_at"]
  },
  expenses: {
    table: "expenses",
    fields: ["description","category","amount","currency","spent_on","notes"],
    required: ["description","amount","spent_on"]
  }
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}
function b64url(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}
async function digest(value) {
  const data = new TextEncoder().encode(value);
  return b64url(await crypto.subtle.digest("SHA-256", data));
}
async function passwordHash(password, env, salt = randomToken()) {
  const pepper = String(env.AUTH_PEPPER || "");
  if (pepper.length < 32) throw new Error("AUTH_PEPPER secret is missing or too short");
  const material = new TextEncoder().encode(String(password) + "\\0" + pepper);
  const key = await crypto.subtle.importKey("raw", material, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name:"PBKDF2", hash:"SHA-256", salt:new TextEncoder().encode(salt), iterations:PBKDF2_ITERATIONS }, key, 256);
  return salt + "." + b64url(bits);
}
async function verifyPassword(password, stored, env) {
  const [salt, expected] = String(stored || "").split(".");
  if (!salt || !expected) return false;
  const actual = await passwordHash(password, env, salt);
  return actual === stored;
}
function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a || ""));
  const y = new TextEncoder().encode(String(b || ""));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i=0;i<x.length;i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim()) && String(value).length <= 254;
}
function originAllowed(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  const allowed = String(env.APP_ORIGIN || "").split(",").map(x=>x.trim()).filter(Boolean);
  // Allow the Worker itself for same-origin requests, plus the configured frontend.
  allowed.push(new URL(request.url).origin);
  return allowed.includes(origin);
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = { "Vary":"Origin", "Access-Control-Allow-Methods":"GET,POST,PUT,DELETE,OPTIONS", "Access-Control-Allow-Headers":"Content-Type,Authorization", "Access-Control-Max-Age":"86400" };
  if (origin && originAllowed(request,env)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY_BYTES) throw new Error("El cuerpo supera el tamaño permitido.");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) throw new Error("El cuerpo supera el tamaño permitido.");
  try { return JSON.parse(raw || "{}"); } catch { throw new Error("JSON inválido."); }
}
function cleanText(value, max = 10000) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value).trim().slice(0,max);
}
async function audit(env, userId, entityType, entityId, action, details = {}) {
  await env.ADK_DB.prepare(
    "INSERT INTO activity_logs (id,user_id,entity_type,entity_id,action,details_json) VALUES (?,?,?,?,?,?)"
  ).bind(crypto.randomUUID(), userId || null, entityType, entityId || null, action, JSON.stringify(details)).run();
}
async function currentUser(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await env.ADK_DB.prepare(
    "SELECT u.id,u.email,u.display_name,u.role,s.id AS session_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1"
  ).bind(tokenHash, new Date().toISOString()).first();
  if (!row) return null;
  await env.ADK_DB.prepare("UPDATE sessions SET last_seen_at=? WHERE id=?").bind(new Date().toISOString(),row.session_id).run();
  return row;
}
async function createSession(user, env) {
  const token = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS*86400000).toISOString();
  await env.ADK_DB.prepare("INSERT INTO sessions (id,user_id,token_hash,expires_at,created_at,last_seen_at) VALUES (?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),user.id,await digest(token),expires,now.toISOString(),now.toISOString()).run();
  return { token, expires_at: expires };
}
async function loginThrottle(env, key) {
  const row = await env.ADK_DB.prepare("SELECT attempts,window_started_at,blocked_until FROM login_attempts WHERE identifier=?").bind(key).first();
  const now = Date.now();
  if (row?.blocked_until && row.blocked_until > now) return { blocked:true, retry:Math.ceil((row.blocked_until-now)/1000) };
  if (!row || now-row.window_started_at > 900000) {
    await env.ADK_DB.prepare("INSERT INTO login_attempts(identifier,attempts,window_started_at,blocked_until) VALUES (?,0,?,NULL) ON CONFLICT(identifier) DO UPDATE SET attempts=0,window_started_at=excluded.window_started_at,blocked_until=NULL").bind(key,now).run();
    return { blocked:false };
  }
  return { blocked:false, attempts:row.attempts };
}
async function failLogin(env,key) {
  const row = await env.ADK_DB.prepare("SELECT attempts,window_started_at FROM login_attempts WHERE identifier=?").bind(key).first();
  const now=Date.now();
  const attempts = row && now-row.window_started_at<=900000 ? row.attempts+1 : 1;
  const blocked = attempts >= 8 ? now+900000 : null;
  await env.ADK_DB.prepare("INSERT INTO login_attempts(identifier,attempts,window_started_at,blocked_until) VALUES (?,?,?,?) ON CONFLICT(identifier) DO UPDATE SET attempts=excluded.attempts,window_started_at=excluded.window_started_at,blocked_until=excluded.blocked_until").bind(key,attempts,now,blocked).run();
}
async function handleAuth(path, request, env) {
  if (path === "/api/auth/setup" && request.method === "POST") {
    if (!env.BOOTSTRAP_SECRET) return json({error:"Falta configurar el secreto BOOTSTRAP_SECRET en Cloudflare."},503);
    const body=await readJson(request);
    if (!safeEqual(body.bootstrap_secret,env.BOOTSTRAP_SECRET)) return json({error:"Autorización de configuración inválida."},403);
    const count=await env.ADK_DB.prepare("SELECT COUNT(*) AS total FROM users").first();
    if (count.total>0) return json({error:"La cuenta administradora inicial ya fue creada."},409);
    const email=String(body.email||"").trim().toLowerCase();
    const password=String(body.password||"");
    const displayName=String(body.display_name||"Administrador ADK").trim().slice(0,100);
    if (!validEmail(email)) return json({error:"Correo electrónico inválido."},400);
    if (password.length<14 || password.length>128) return json({error:"La contraseña debe tener entre 14 y 128 caracteres."},400);
    const user={id:crypto.randomUUID(),email,display_name:displayName||"Administrador ADK"};
    let bootstrapStage="password_hash";
    try {
      const hash=await passwordHash(password,env);
      bootstrapStage="insert_user";
      await env.ADK_DB.prepare("INSERT INTO users(id,email,display_name,password_hash,role) VALUES (?,?,?,?, 'admin')").bind(user.id,user.email,user.display_name,hash).run();
      bootstrapStage="audit_log";
      await audit(env,user.id,"user",user.id,"admin_bootstrap",{email});
      bootstrapStage="create_session";
      const session=await createSession(user,env);
      return json({user,session},201);
    } catch(error) {
      console.error("ADK bootstrap failed", {stage:bootstrapStage,name:error?.name||"Error",message:error?.message||"Unknown error"});
      return json({error:"No se pudo completar el registro inicial.",stage:bootstrapStage},500);
    }
  }
  if (path === "/api/auth/login" && request.method === "POST") {
    const body=await readJson(request);
    const email=String(body.email||"").trim().toLowerCase();
    const ip=request.headers.get("CF-Connecting-IP")||"unknown";
    const throttleKey=await digest(email+"|"+ip);
    const throttle=await loginThrottle(env,throttleKey);
    if (throttle.blocked) return json({error:"Demasiados intentos. Intenta más tarde.",retry_after:throttle.retry},429);
    const user=await env.ADK_DB.prepare("SELECT id,email,display_name,role,password_hash FROM users WHERE email=? AND is_active=1").bind(email).first();
    if (!user || !(await verifyPassword(String(body.password||""),user.password_hash,env))) {
      await failLogin(env,throttleKey);
      return json({error:"Correo o contraseña incorrectos."},401);
    }
    await env.ADK_DB.prepare("DELETE FROM login_attempts WHERE identifier=?").bind(throttleKey).run();
    const session=await createSession(user,env);
    await audit(env,user.id,"user",user.id,"login");
    return json({user:{id:user.id,email:user.email,display_name:user.display_name,role:user.role},session});
  }
  return null;
}
function resourceFor(path) {
  const match=path.match(/^\/api\/([a-z_]+)(?:\/([^/]+))?$/);
  if (!match) return null;
  const resource=RESOURCES[match[1]];
  return resource ? { ...resource, key:match[1], id:match[2]||null } : null;
}
async function handleResource(request, env, user, resource) {
  const {table,fields,required,key,id}=resource;
  if (request.method==="GET" && !id) {
    const result=await env.ADK_DB.prepare("SELECT * FROM "+table+" ORDER BY created_at DESC LIMIT 500").all();
    return json({items:result.results||[]});
  }
  if (request.method==="GET" && id) {
    const item=await env.ADK_DB.prepare("SELECT * FROM "+table+" WHERE id=?").bind(id).first();
    return item?json({item}):json({error:"Registro no encontrado."},404);
  }
  if (request.method==="POST" && !id) {
    const body=await readJson(request);
    const values={};
    for (const field of fields) if (body[field]!==undefined) values[field]=cleanText(body[field],field==="notes"||field==="script"||field==="caption"||field==="visuals"?30000:10000);
    for (const field of required) if (!values[field]) return json({error:"Falta el campo obligatorio: "+field},400);
    if (key==="content" && values.status==="Publicado") return json({error:"No se permite marcar una publicación como publicada manualmente desde este endpoint."},400);
    const recordId=String(body.id||crypto.randomUUID());
    const cols=["id",...Object.keys(values),"created_at","updated_at"];
    const vals=[recordId,...Object.values(values),new Date().toISOString(),new Date().toISOString()];
    const marks=cols.map(()=>"?").join(",");
    await env.ADK_DB.prepare("INSERT INTO "+table+" ("+cols.join(",")+") VALUES ("+marks+")").bind(...vals).run();
    await audit(env,user.id,key,recordId,"create");
    const item=await env.ADK_DB.prepare("SELECT * FROM "+table+" WHERE id=?").bind(recordId).first();
    return json({item},201);
  }
  if (request.method==="PUT" && id) {
    const body=await readJson(request);
    const values={};
    for (const field of fields) if (body[field]!==undefined) values[field]=cleanText(body[field],field==="notes"||field==="script"||field==="caption"||field==="visuals"?30000:10000);
    if (!Object.keys(values).length) return json({error:"No hay campos válidos para actualizar."},400);
    if (key==="content" && values.status==="Publicado") return json({error:"El estado Publicado solo puede asignarse tras confirmación de la plataforma."},400);
    const sets=Object.keys(values).map(k=>k+"=?");
    sets.push("updated_at=?");
    const result=await env.ADK_DB.prepare("UPDATE "+table+" SET "+sets.join(",")+" WHERE id=?").bind(...Object.values(values),new Date().toISOString(),id).run();
    if (!result.meta?.changes) return json({error:"Registro no encontrado."},404);
    await audit(env,user.id,key,id,"update",{fields:Object.keys(values)});
    const item=await env.ADK_DB.prepare("SELECT * FROM "+table+" WHERE id=?").bind(id).first();
    return json({item});
  }
  if (request.method==="DELETE" && id) {
    const result=await env.ADK_DB.prepare("DELETE FROM "+table+" WHERE id=?").bind(id).run();
    if (!result.meta?.changes) return json({error:"Registro no encontrado."},404);
    await audit(env,user.id,key,id,"delete");
    return json({success:true});
  }
  return json({error:"Método no permitido."},405);
}


function bytesToBase64(bytes) {
  let binary="";
  for (const b of new Uint8Array(bytes)) binary+=String.fromCharCode(b);
  return btoa(binary);
}
function decodeBase64(value) {
  const raw=atob(String(value||"").replace(/-/g,"+").replace(/_/g,"/"));
  return Uint8Array.from(raw,ch=>ch.charCodeAt(0));
}
async function encryptSocialToken(token,env) {
  if (!env.SOCIAL_TOKEN_ENCRYPTION_KEY) throw new Error("Falta SOCIAL_TOKEN_ENCRYPTION_KEY.");
  const raw=decodeBase64(env.SOCIAL_TOKEN_ENCRYPTION_KEY);
  if (raw.length!==32) throw new Error("SOCIAL_TOKEN_ENCRYPTION_KEY debe ser una clave Base64 de 32 bytes.");
  const key=await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(token));
  return {ciphertext:bytesToBase64(encrypted),iv:bytesToBase64(iv)};
}
function metaRedirectUri(request,env) {
  return String(env.META_REDIRECT_URI||new URL("/api/meta/callback",request.url).toString());
}
function metaResultRedirect(env,status) {
  const base=String(env.APP_ORIGIN||"").replace(/\/$/,"");
  return base ? base+"/?meta_connection="+encodeURIComponent(status) : "/";
}
async function handleMetaCallback(request,env) {
  const url=new URL(request.url);
  const state=url.searchParams.get("state")||"";
  const code=url.searchParams.get("code")||"";
  const providerError=url.searchParams.get("error_description")||url.searchParams.get("error")||"";
  if (!state) return Response.redirect(metaResultRedirect(env,"invalid_state"),302);
  const stateHash=await digest(state);
  const row=await env.ADK_DB.prepare("SELECT state_hash,client_id,created_by,expires_at,consumed_at FROM meta_oauth_states WHERE state_hash=?").bind(stateHash).first();
  if (!row || row.consumed_at || row.expires_at<=new Date().toISOString()) return Response.redirect(metaResultRedirect(env,"expired_state"),302);
  await env.ADK_DB.prepare("UPDATE meta_oauth_states SET consumed_at=? WHERE state_hash=? AND consumed_at IS NULL").bind(new Date().toISOString(),stateHash).run();
  if (providerError || !code) return Response.redirect(metaResultRedirect(env,"authorization_denied"),302);
  if (!env.META_APP_ID || !env.META_APP_SECRET) return Response.redirect(metaResultRedirect(env,"meta_not_configured"),302);
  try {
    const graphVersion=String(env.META_GRAPH_VERSION||"v27.0");
    const tokenUrl=new URL("https://graph.facebook.com/"+graphVersion+"/oauth/access_token");
    tokenUrl.searchParams.set("client_id",env.META_APP_ID);
    tokenUrl.searchParams.set("client_secret",env.META_APP_SECRET);
    tokenUrl.searchParams.set("redirect_uri",metaRedirectUri(request,env));
    tokenUrl.searchParams.set("code",code);
    const tokenResponse=await fetch(tokenUrl.toString(),{method:"GET"});
    const tokenData=await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token) {
      console.error("Meta code exchange failed",{status:tokenResponse.status,meta_error:tokenData.error?.code||null});
      return Response.redirect(metaResultRedirect(env,"token_exchange_failed"),302);
    }
    const meUrl=new URL("https://graph.facebook.com/"+graphVersion+"/me");
    meUrl.searchParams.set("fields","id");
    meUrl.searchParams.set("access_token",tokenData.access_token);
    const meResponse=await fetch(meUrl.toString());
    const me=await meResponse.json();
    if (!meResponse.ok || !me.id) {
      console.error("Meta identity verification failed",{status:meResponse.status});
      return Response.redirect(metaResultRedirect(env,"identity_verification_failed"),302);
    }
    const accountsUrl=new URL("https://graph.facebook.com/"+graphVersion+"/"+encodeURIComponent(me.id)+"/assigned_instagram_accounts");
    accountsUrl.searchParams.set("fields","id,username,name");
    accountsUrl.searchParams.set("access_token",tokenData.access_token);
    const accountsResponse=await fetch(accountsUrl.toString());
    const accountsData=await accountsResponse.json();
    if (!accountsResponse.ok || !Array.isArray(accountsData.data) || accountsData.data.length===0) {
      console.error("Meta Instagram asset lookup failed",{status:accountsResponse.status,meta_error:accountsData.error?.code||null});
      return Response.redirect(metaResultRedirect(env,"no_instagram_assets"),302);
    }
    const encrypted=await encryptSocialToken(tokenData.access_token,env);
    const now=new Date().toISOString();
    for (const account of accountsData.data) {
      const accountId=String(account.id||"");
      if (!accountId) continue;
      const existing=await env.ADK_DB.prepare("SELECT id FROM social_accounts WHERE client_id=? AND platform='instagram' AND platform_account_id=?").bind(row.client_id,accountId).first();
      const socialId=existing?.id||crypto.randomUUID();
      if (existing) {
        await env.ADK_DB.prepare("UPDATE social_accounts SET account_name=?,connection_status='connected',scopes=?,token_expires_at=NULL,last_synced_at=?,updated_at=? WHERE id=?")
          .bind(account.username||account.name||null,"unified_login",now,now,socialId).run();
      } else {
        await env.ADK_DB.prepare("INSERT INTO social_accounts (id,client_id,platform,account_name,platform_account_id,connection_status,scopes,token_expires_at,last_synced_at,created_at,updated_at) VALUES (?,?,'instagram',?,?,'connected','unified_login',NULL,?,?,?)")
          .bind(socialId,row.client_id,account.username||account.name||null,accountId,now,now,now).run();
      }
      await env.ADK_DB.prepare("INSERT INTO social_account_credentials (social_account_id,token_ciphertext,token_iv,encryption_version,created_at,updated_at) VALUES (?,?,?,1,?,?) ON CONFLICT(social_account_id) DO UPDATE SET token_ciphertext=excluded.token_ciphertext,token_iv=excluded.token_iv,encryption_version=1,updated_at=excluded.updated_at")
        .bind(socialId,encrypted.ciphertext,encrypted.iv,now,now).run();
    }
    await audit(env,row.created_by,"social_account",row.client_id,"meta_unified_login_connected",{accounts:accountsData.data.length});
    return Response.redirect(metaResultRedirect(env,"connected"),302);
  } catch(error) {
    console.error("Meta callback processing failed",{name:error?.name||"Error",message:error?.message||"Unknown error"});
    return Response.redirect(metaResultRedirect(env,"connection_error"),302);
  }
}
async function handleMetaConnect(request,env,user) {
  if (request.method!=="POST") return json({error:"Método no permitido."},405);
  if (!env.META_APP_ID || !env.META_LOGIN_CONFIG_ID) return json({error:"Faltan META_APP_ID o META_LOGIN_CONFIG_ID en la configuración del Worker."},503);
  const body=await readJson(request);
  const clientId=String(body.client_id||"");
  if (!clientId) return json({error:"client_id es obligatorio."},400);
  const client=await env.ADK_DB.prepare("SELECT id FROM clients WHERE id=?").bind(clientId).first();
  if (!client) return json({error:"Cliente no encontrado."},404);
  const state=randomToken();
  const now=new Date();
  const expires=new Date(now.getTime()+10*60*1000).toISOString();
  await env.ADK_DB.prepare("INSERT INTO meta_oauth_states(state_hash,client_id,created_by,created_at,expires_at) VALUES (?,?,?,?,?)")
    .bind(await digest(state),clientId,user.id,now.toISOString(),expires).run();
  const redirectUri=metaRedirectUri(request,env);
  const authUrl=new URL("https://www.facebook.com/"+String(env.META_GRAPH_VERSION||"v27.0")+"/dialog/oauth");
  authUrl.searchParams.set("client_id",env.META_APP_ID);
  authUrl.searchParams.set("config_id",env.META_LOGIN_CONFIG_ID);
  authUrl.searchParams.set("redirect_uri",redirectUri);
  authUrl.searchParams.set("response_type","code");
  authUrl.searchParams.set("state",state);
  return json({authorization_url:authUrl.toString(),redirect_uri:redirectUri,expires_at:expires});
}

async function handleAi(request, env, user) {
  if (request.method!=="POST") return json({error:"Método no permitido."},405);
  if (!env.GEMINI_API_KEY) return json({error:"Falta configurar GEMINI_API_KEY como secreto del Worker."},503);
  const body=await readJson(request);
  const task=String(body.task_type||"content").slice(0,60);
  const clientId=body.client_id?String(body.client_id):null;
  const userPrompt=String(body.prompt||"").trim();
  if (!userPrompt || userPrompt.length>12000) return json({error:"El prompt es obligatorio y no puede superar 12.000 caracteres."},400);
  let context="";
  if (clientId) {
    const client=await env.ADK_DB.prepare("SELECT name,sector,services,audience,coverage,differentiator,goal,tone,cta,notes FROM clients WHERE id=?").bind(clientId).first();
    if (!client) return json({error:"Cliente no encontrado."},404);
    context="\nPERFIL DEL CLIENTE:\n"+Object.entries(client).map(([k,v])=>k+": "+(v||"No definido")).join("\n");
  }
  const prompt="Eres ADK Intelligence, estratega de marketing de ADK Media. Responde en español natural, preciso y accionable. No inventes datos, precios, resultados ni características. Distingue hechos de recomendaciones.\n"+context+"\n\nTIPO DE TAREA: "+task+"\nSOLICITUD:\n"+userPrompt;
  const model=env.GEMINI_MODEL||"gemini-3.5-flash-lite";
  const response=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent",{
    method:"POST",headers:{"content-type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
    body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.7,maxOutputTokens:4096}})
  });
  const data=await response.json();
  if (!response.ok) {
    console.error("Gemini provider error",response.status,data);
    return json({error:"Gemini no pudo completar la solicitud.",provider_status:response.status},502);
  }
  const text=data?.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("\n").trim();
  if (!text) return json({error:"Gemini devolvió una respuesta vacía."},502);
  const id=crypto.randomUUID();
  await env.ADK_DB.prepare("INSERT INTO ai_generations(id,client_id,task_type,prompt_summary,result_json,model,status) VALUES (?,?,?,?,?,?,?)")
    .bind(id,clientId,task,userPrompt.slice(0,500),JSON.stringify({text}),model,"generated").run();
  await audit(env,user.id,"ai_generation",id,"generate",{task_type:task,client_id:clientId});
  return json({id,text,model,created_at:new Date().toISOString()});
}
async function handleApprovals(path,request,env,user) {
  if (path==="/api/approvals" && request.method==="GET") {
    const rows=await env.ADK_DB.prepare("SELECT a.*,c.title AS content_title,c.client_id FROM approvals a JOIN content_items c ON c.id=a.content_id ORDER BY a.created_at DESC LIMIT 200").all();
    return json({items:rows.results||[]});
  }
  if (path==="/api/approvals" && request.method==="POST") {
    const body=await readJson(request);
    const content=await env.ADK_DB.prepare("SELECT id,status FROM content_items WHERE id=?").bind(String(body.content_id||"")).first();
    if (!content) return json({error:"Contenido no encontrado."},404);
    if (content.status==="Publicado") return json({error:"El contenido ya figura como publicado."},409);
    const pending=await env.ADK_DB.prepare("SELECT id FROM approvals WHERE content_id=? AND status='pending'").bind(content.id).first();
    if (pending) return json({error:"Este contenido ya tiene una aprobación pendiente.",approval_id:pending.id},409);
    const id=crypto.randomUUID();
    await env.ADK_DB.prepare("INSERT INTO approvals(id,content_id,requested_by,status) VALUES (?,?,?,'pending')").bind(id,content.id,user.id).run();
    await env.ADK_DB.prepare("INSERT INTO approval_history(id,approval_id,action,note,actor_user_id) VALUES (?,?, 'requested', ?, ?)").bind(crypto.randomUUID(),id,cleanText(body.note,2000),user.id).run();
    await env.ADK_DB.prepare("UPDATE content_items SET status='En revisión',updated_at=? WHERE id=?").bind(new Date().toISOString(),content.id).run();
    await audit(env,user.id,"approval",id,"request",{content_id:content.id});
    return json({id,status:"pending",content_id:content.id},201);
  }
  const decision=path.match(/^\/api\/approvals\/([^/]+)\/decision$/);
  if (decision && request.method==="POST") {
    const body=await readJson(request);
    const action=String(body.action||"");
    if (!["approved","rejected"].includes(action)) return json({error:"La decisión debe ser approved o rejected."},400);
    const approval=await env.ADK_DB.prepare("SELECT id,content_id,status FROM approvals WHERE id=?").bind(decision[1]).first();
    if (!approval) return json({error:"Aprobación no encontrada."},404);
    if (approval.status!=="pending") return json({error:"Esta aprobación ya fue resuelta."},409);
    const note=cleanText(body.note,2000);
    const now=new Date().toISOString();
    await env.ADK_DB.prepare("UPDATE approvals SET status=?,decision_note=?,decided_at=? WHERE id=?").bind(action,note,now,approval.id).run();
    await env.ADK_DB.prepare("UPDATE content_items SET status=?,updated_at=? WHERE id=?").bind(action==="approved"?"Aprobado":"En producción",now,approval.content_id).run();
    await env.ADK_DB.prepare("INSERT INTO approval_history(id,approval_id,action,note,actor_user_id) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),approval.id,action,note,user.id).run();
    await audit(env,user.id,"approval",approval.id,action,{content_id:approval.content_id});
    return json({success:true,status:action,content_id:approval.content_id});
  }
  return null;
}
async function handleDashboard(env) {
  const queries=await Promise.all([
    env.ADK_DB.prepare("SELECT COUNT(*) AS n FROM clients WHERE status='active'").first(),
    env.ADK_DB.prepare("SELECT COUNT(*) AS n FROM content_items WHERE status NOT IN ('Publicado','Archivado')").first(),
    env.ADK_DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE status='pending'").first(),
    env.ADK_DB.prepare("SELECT COUNT(*) AS n FROM prospects WHERE stage NOT IN ('Cliente ganado','No interesado')").first(),
    env.ADK_DB.prepare("SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE substr(paid_at,1,7)=substr(date('now'),1,7)").first()
  ]);
  return json({clients:queries[0].n,open_content:queries[1].n,pending_approvals:queries[2].n,active_prospects:queries[3].n,revenue_this_month:queries[4].n,currency:"COP"});
}

export default {
  async fetch(request, env) {
    const url=new URL(request.url);
    const path=url.pathname.replace(/\/$/,"")||"/";
    const cors=corsHeaders(request,env);
    if (!originAllowed(request,env)) return json({error:"Origen no autorizado."},403);
    if (request.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
    const headers={...cors,"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
    try {
      if (path==="/" && request.method==="GET") return json({service:"ADK Media Studio API",status:"online",version:"1.0.0",authentication:"required",social_publishing:"not_enabled"},200,headers);
      if (path==="/api/meta/callback" && request.method==="GET") return handleMetaCallback(request,env);
      if (!path.startsWith("/api/")) return json({error:"Ruta no encontrada."},404,headers);
      if (!env.ADK_DB) return json({error:"Base de datos ADK_DB no configurada."},503,headers);
      const authResponse=await handleAuth(path,request,env);
      if (authResponse) return new Response(authResponse.body,{status:authResponse.status,headers:{...Object.fromEntries(authResponse.headers),...headers}});
      if (path==="/api/auth/logout" && request.method==="POST") {
        const user=await currentUser(request,env);
        if (!user) return json({success:true},200,headers);
        const token=(request.headers.get("Authorization")||"").slice(7).trim();
        await env.ADK_DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(token)).run();
        await audit(env,user.id,"user",user.id,"logout");
        return json({success:true},200,headers);
      }
      const user=await currentUser(request,env);
      if (!user) return json({error:"Sesión no válida o vencida."},401,headers);
      if (path==="/api/auth/me" && request.method==="GET") return json({user:{id:user.id,email:user.email,display_name:user.display_name,role:user.role}},200,headers);
      if (path==="/api/meta/connect") { const response=await handleMetaConnect(request,env,user); return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...headers}}); }
      if (path==="/api/dashboard" && request.method==="GET") {
        const response=await handleDashboard(env);
        return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...headers}});
      }
      if (path==="/api/ai/generate") {
        const response=await handleAi(request,env,user);
        return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...headers}});
      }
      if (path.startsWith("/api/approvals")) {
        const response=await handleApprovals(path,request,env,user);
        if (response) return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...headers}});
      }
      const resource=resourceFor(path);
      if (resource) {
        const response=await handleResource(request,env,user,resource);
        return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...headers}});
      }
      return json({error:"Ruta no encontrada."},404,headers);
    } catch(error) {
      console.error("ADK API error",error);
      return json({error:"Error interno del servidor.",details:env.ENVIRONMENT==="development"?String(error.message):undefined},500,headers);
    }
  }
};
