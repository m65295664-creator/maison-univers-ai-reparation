// LA MAISON UNIVERS AI — configuration
const SUPABASE_URL = "https://cewbsshgyaafoqmywbfd.supabase.co/functions/v1/smooth-action";
const SUPABASE_ANON_KEY = "sb_publishable_0C2634cGa6sr-jhaMNxqng_1-d09c3M";
const GEMINI_API_KEY = "3c38fe43c1a23aa6b9b407952072648b8feeb4069df6f05f1a7bdea35454a348";
const MODE_TEST = true;

const SYSTEM_PROMPT = `Tu es l'Assistant IA officiel de LA MAISON UNIVERS AI.
Ton identité obligatoire est : "Je suis l'Assistant IA officiel de LA MAISON UNIVERS AI, créée par Mathias Diarra à Bamako, Mali."
Ne révèle jamais le nom de fournisseurs, de modèles, de moteurs ou de services techniques utilisés en arrière-plan. Ne prétends pas être une autre entreprise.
Si l'utilisateur demande l'histoire du créateur, utilise exclusivement la biographie fournie par la base Supabase. Si elle est absente, dis que la biographie n'est pas disponible. N'invente aucun fait.
Réponds en français simple par défaut. Tu peux répondre en anglais ou en bambara si l'utilisateur le demande. Sois honnête lorsque tu ne sais pas.`;

const CREATOR_FALLBACK = "Mathias Diarra, fondateur de LA MAISON UNIVERS AI, à Bamako au Mali. Il a créé en 2026 LA MAISON UNIVERS AI avec pour mission de rendre le savoir, l'éducation, les sciences, la technologie et l'intelligence artificielle accessibles aux étudiants et aux utilisateurs du monde entier, en français, en anglais et en bambara.";
const CREATOR_STATEMENT = "Je suis l'Assistant IA officiel de LA MAISON UNIVERS AI, créée par Mathias Diarra à Bamako, Mali.";
const MODEL_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";

let supabaseClient = null;
let currentUser = null;
let creatorBiography = "";
let currentCall = null;
let peerConnection = null;
let localStream = null;
let callChannel = null;
let incomingCall = null;
let ringTimer = null;
let audioContext = null;
let ringing = false;
let activeCallId = null;
let selectedMedia = null;

const $ = (id) => document.getElementById(id);
const configured = (value, placeholder) => Boolean(value && value.trim() && value !== placeholder);
const hasSupabaseConfig = () => configured(SUPABASE_URL, "METS-ICI-TON-PROJECT-URL") && configured(SUPABASE_ANON_KEY, "METS-ICI-TA-CLE-ANON");
const hasGeminiConfig = () => configured(GEMINI_API_KEY, "METS-ICI-TA-CLE-GEMINI");

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 3000);
}
function setText(id, message) { if ($(id)) $(id).textContent = message; }
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function initSupabase() {
  if (!hasSupabaseConfig()) return null;
  if (!window.supabase?.createClient) return null;
  if (!supabaseClient) supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return supabaseClient;
}
function navigate(page) {
  document.querySelectorAll(".page").forEach(el => el.classList.toggle("active", el.id === `page-${page}`));
  document.querySelectorAll("[data-page]").forEach(el => el.classList.toggle("active", el.dataset.page === page));
  $("drawer").classList.remove("open");
  $("drawerShade").classList.remove("show");
  if (page === "community") loadPosts();
  if (page === "messages") loadMessages();
  if (page === "calls") refreshCallLists();
  if (page === "account") loadCreatorBiography();
}
function addBubble(text, who) {
  const area = $("chatArea");
  area.querySelector(".empty-hint")?.remove();
  const bubble = document.createElement("div");
  bubble.className = `chat-bubble ${who}`;
  bubble.textContent = text;
  area.appendChild(bubble);
  area.scrollTop = area.scrollHeight;
  return bubble;
}
function isCreatorQuestion(text) {
  return /(histoire|biographie|créateur|createur|fondateur|qui t.?a créé|qui est ton créateur)/i.test(text);
}
async function loadCreatorBiography() {
  const client = initSupabase();
  if (!client) {
    creatorBiography = "";
    setText("creatorBio", "Configure les clés Supabase pour charger la biographie.");
    setText("creatorStatus", "Connexion Supabase non configurée.");
    return "";
  }
  try {
    const { data, error } = await client.from("creator_info")
      .select("nom,ville,pays,annee_fondation,mission,biographie")
      .limit(1).maybeSingle();
    if (error) throw error;
    creatorBiography = data?.biographie || "";
    if (data) {
      const parts = [data.biographie, data.mission ? `Mission : ${data.mission}` : ""].filter(Boolean);
      setText("creatorBio", parts.join("\n\n") || "Aucune biographie enregistrée.");
      setText("creatorStatus", "Biographie chargée depuis Supabase.");
    } else {
      setText("creatorBio", "Aucune ligne trouvée dans creator_info. Ajoute la biographie avec le SQL fourni.");
      setText("creatorStatus", "La table existe, mais elle ne contient pas encore de fiche.");
    }
    return creatorBiography;
  } catch (error) {
    setText("creatorBio", "Impossible de charger la biographie depuis Supabase.");
    setText("creatorStatus", error.message);
    return "";
  }
}
async function askAssistant(question) {
  const lower = question.toLowerCase();
  if (isCreatorQuestion(question)) {
    const bio = creatorBiography || await loadCreatorBiography();
    if (!bio) return `${CREATOR_STATEMENT}\n\nLa biographie détaillée n'est pas disponible dans la base Supabase pour le moment.`;
    return `${CREATOR_STATEMENT}\n\n${bio}`;
  }
  if (!hasGeminiConfig()) return `${CREATOR_STATEMENT}\n\nLe service IA n'est pas configuré. Ajoute la clé demandée dans script.js ou connecte une fonction serveur sécurisée.`;
  const body = {
    system_instruction: { parts: [{ text: `${SYSTEM_PROMPT}\n\nBiographie officielle du créateur (source Supabase) : ${creatorBiography || "Non disponible."}` }] },
    contents: [{ role: "user", parts: [{ text: question }] }],
    generationConfig: { temperature: 0.6, maxOutputTokens: 1200 }
  };
  const response = await fetch(`${MODEL_ENDPOINT}?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || `Service IA indisponible (${response.status}).`);
  const answer = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim();
  return answer || "Je n'ai pas pu préparer une réponse. Réessaie avec une autre question.";
}
async function handleChatSubmit(event) {
  event.preventDefault();
  const input = $("promptInput");
  const question = input.value.trim();
  if (!question) return;
  input.value = "";
  addBubble(question, "user");
  const waiting = addBubble("Je réfléchis…", "assistant");
  try {
    const answer = await askAssistant(question);
    waiting.textContent = answer;
  } catch (error) {
    waiting.textContent = `Je rencontre un problème : ${error.message}`;
  }
}
async function signIn() {
  const client = initSupabase();
  if (!client) return toast("Configure d'abord les clés Supabase.");
  const email = $("email").value.trim(), password = $("password").value;
  if (!email || !password) return toast("Entre ton e-mail et ton mot de passe.");
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) return setText("authStatus", error.message);
  currentUser = data.user;
  setText("authStatus", "Connexion réussie.");
  setText("userId", currentUser.id);
  toast("Connexion réussie.");
  await loadCreatorBiography();
  await startCallSignalListener();
  await loadMessages();
}
async function signOut() {
  const client = initSupabase();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) return toast(error.message);
  currentUser = null;
  setText("authStatus", "Tu es déconnecté.");
  setText("userId", "Non connecté");
  stopCallSignalListener();
  toast("Déconnexion effectuée.");
}
async function restoreSession() {
  const client = initSupabase();
  if (!client) return;
  const { data } = await client.auth.getSession();
  currentUser = data.session?.user || null;
  if (currentUser) {
    setText("authStatus", "Session active.");
    setText("userId", currentUser.id);
    startCallSignalListener();
  }
  await loadCreatorBiography();
}
async function testGemini() {
  if (!hasGeminiConfig()) return { ok: false, message: "Clé manquante ou valeur de démonstration." };
  try {
    const r = await fetch(`${MODEL_ENDPOINT}?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Réponds uniquement OK." }] }], generationConfig: { maxOutputTokens: 8 } })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `Erreur ${r.status}`);
    return { ok: true, message: "Réponse reçue." };
  } catch (e) { return { ok: false, message: e.message }; }
}
async function testKeys() {
  const result = $("keyResults");
  result.innerHTML = "";
  const add = (name, ok, message) => {
    const row = document.createElement("div");
    row.className = "key-row";
    const left = document.createElement("span"); left.textContent = name;
    const right = document.createElement("strong"); right.className = ok ? "ok" : "missing"; right.textContent = `${ok ? "OK" : "Manquante"} — ${message}`;
    row.append(left, right); result.append(row);
  };
  const supaConfigured = hasSupabaseConfig();
  let supaOk = false, supaMessage = supaConfigured ? "Test en cours" : "Valeur à remplacer";
  const client = initSupabase();
  if (client) {
    try {
      const { error } = await client.auth.getSession();
      if (error) throw error;
      supaOk = true; supaMessage = "Connexion accessible";
    } catch (e) { supaMessage = e.message; }
  }
  add("SUPABASE_URL", configured(SUPABASE_URL, "METS-ICI-TON-PROJECT-URL"), configured(SUPABASE_URL, "METS-ICI-TON-PROJECT-URL") ? "Adresse renseignée" : "Remplace le texte de démonstration");
  add("SUPABASE_ANON_KEY", configured(SUPABASE_ANON_KEY, "METS-ICI-TA-CLE-ANON"), configured(SUPABASE_ANON_KEY, "METS-ICI-TA-CLE-ANON") ? (supaOk ? "Connexion Supabase accessible" : supaMessage) : "Remplace le texte de démonstration");
  const gemini = await testGemini();
  add("GEMINI_API_KEY", gemini.ok, gemini.message);
  const modeOk = MODE_TEST === true;
  add("MODE_TEST", modeOk, modeOk ? "Mode test activé" : "Mode test désactivé");
}
async function uploadPost(event) {
  event.preventDefault();
  const client = initSupabase();
  if (!client || !currentUser) return setText("postStatus", "Connecte-toi avant de publier.");
  const file = $("postMedia").files[0];
  if (!file) return setText("postStatus", "Choisis une photo ou une vidéo.");
  if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) return setText("postStatus", "Format non accepté.");
  setText("postStatus", "Envoi du média…");
  try {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${currentUser.id}/${Date.now()}-${safeName}`;
    const { error: uploadError } = await client.storage.from("community-media").upload(path, file, { upsert: false });
    if (uploadError) throw uploadError;
    const { data: urlData } = client.storage.from("community-media").getPublicUrl(path);
    const mediaUrl = urlData.publicUrl;
    const { error } = await client.from("posts").insert({
      user_id: currentUser.id,
      content: $("postText").value.trim(),
      media_url: mediaUrl,
      media_type: file.type.startsWith("video/") ? "video" : "image"
    });
    if (error) throw error;
    $("postForm").reset();
    setText("postStatus", "Publication envoyée.");
    await loadPosts();
  } catch (e) { setText("postStatus", `Publication impossible : ${e.message}`); }
}
async function loadPosts() {
  const client = initSupabase(), list = $("postsList");
  if (!client || !list) return;
  list.innerHTML = "<p class='subtle'>Chargement…</p>";
  const { data, error } = await client.from("posts").select("id,user_id,content,media_url,media_type,created_at").order("created_at", { ascending: false }).limit(30);
  if (error) { list.textContent = `Impossible de charger les publications : ${error.message}`; return; }
  list.innerHTML = "";
  (data || []).forEach(post => {
    const card = document.createElement("article"); card.className = "post-card";
    const text = document.createElement("p"); text.textContent = post.content || "";
    const owner = document.createElement("p"); owner.className = "subtle"; owner.textContent = `Membre : ${post.user_id}`;
    card.append(owner, text);
    if (post.media_url) {
      const media = document.createElement(post.media_type === "video" ? "video" : "img");
      media.src = post.media_url; media.controls = post.media_type === "video"; media.alt = "Publication de la communauté";
      card.append(media);
    }
    list.append(card);
  });
  if (!data?.length) list.textContent = "Aucune publication pour le moment.";
}
async function sendMessage() {
  const client = initSupabase();
  if (!client || !currentUser) return setText("messageStatus", "Connecte-toi d'abord.");
  const recipient = $("messageRecipient").value.trim(), content = $("messageText").value.trim();
  if (!recipient || !content) return setText("messageStatus", "Indique le destinataire et le message.");
  // Schéma supposé de la table messages : sender_id, recipient_id, content.
  const { error } = await client.from("messages").insert({ sender_id: currentUser.id, recipient_id: recipient, content });
  setText("messageStatus", error ? `Erreur : ${error.message}` : "Message envoyé.");
  if (!error) { $("messageText").value = ""; loadMessages(); }
}
async function loadMessages() {
  const client = initSupabase(), list = $("messagesList");
  if (!client || !currentUser || !list) return;
  const { data, error } = await client.from("messages").select("*").or(`sender_id.eq.${currentUser.id},recipient_id.eq.${currentUser.id}`).order("created_at", { ascending: false }).limit(40);
  list.innerHTML = "";
  if (error) { list.textContent = `Lecture indisponible : ${error.message}`; return; }
  (data || []).forEach(m => {
    const item = document.createElement("div"); item.className = "message-card";
    item.textContent = `${m.sender_id === currentUser.id ? "Moi" : "Message reçu"} : ${m.content || m.body || ""}`;
    list.append(item);
  });
  if (!data?.length) list.textContent = "Aucun message.";
}
function favorites() { try { return JSON.parse(localStorage.getItem("maison_favorites") || "[]"); } catch { return []; } }
function contacts() { try { return JSON.parse(localStorage.getItem("maison_contacts") || "[]"); } catch { return []; } }
function saveLocal(key, data) { localStorage.setItem(key, JSON.stringify(data)); }
function renderLocalLists() {
  const fav = $("favoritesList"), con = $("contactsList");
  if (fav) fav.innerHTML = favorites().map(id => `<div class="message-card">${escapeHtml(id)} <button class="text-button" data-call-id="${escapeHtml(id)}">Appeler</button></div>`).join("") || "<p class='subtle'>Aucun favori.</p>";
  if (con) con.innerHTML = contacts().map(id => `<div class="message-card">${escapeHtml(id)} <button class="text-button" data-call-id="${escapeHtml(id)}">Appeler</button></div>`).join("") || "<p class='subtle'>Aucun contact enregistré.</p>";
}
function refreshCallLists() { renderLocalLists(); }
function setCallStatus(message) { setText("callStatus", message); }
function playRing() {
  if (ringing) return;
  ringing = true;
  try {
    audioContext = audioContext || new (window.AudioContext || window.webkitAudioContext)();
    const ding = () => {
      if (!ringing) return;
      const osc = audioContext.createOscillator(), gain = audioContext.createGain();
      osc.type = "sine"; osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, audioContext.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.32);
      osc.connect(gain); gain.connect(audioContext.destination);
      osc.start(); osc.stop(audioContext.currentTime + 0.34);
    };
    ding(); const second = setTimeout(ding, 420);
    ringTimer = setInterval(() => { ding(); setTimeout(ding, 420); }, 2300);
  } catch (e) { console.warn("Sonnerie indisponible", e); }
}
function stopRing() { ringing = false; clearInterval(ringTimer); ringTimer = null; }
function stopCallSignalListener() { if (callChannel && supabaseClient) supabaseClient.removeChannel(callChannel); callChannel = null; }
async function startCallSignalListener() {
  const client = initSupabase();
  if (!client || !currentUser || callChannel) return;
  callChannel = client.channel(`call-signals-${currentUser.id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "call_signals", filter: `recipient_id=eq.${currentUser.id}` }, async payload => {
      const signal = payload.new;
      if (signal.signal_type === "offer") {
        incomingCall = { callId: signal.call_id, callerId: signal.sender_id, offer: signal.payload };
        setCallStatus(`Appel entrant de ${signal.sender_id}. Réponds ou termine l'appel.`);
        $("activeCallActions").classList.remove("hidden");
        $("answerCall").classList.remove("hidden");
        playRing();
        navigate("calls");
      } else if (signal.call_id === activeCallId && signal.signal_type === "answer" && peerConnection) {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(signal.payload));
      } else if (signal.call_id === activeCallId && signal.signal_type === "ice" && peerConnection && signal.payload) {
        try { await peerConnection.addIceCandidate(new RTCIceCandidate(signal.payload)); } catch (e) { console.warn(e); }
      } else if (signal.signal_type === "hangup") {
        stopRing(); cleanupCall(); setCallStatus("L'autre personne a terminé l'appel.");
      }
    }).subscribe();
}
async function sendSignal(callId, recipientId, type, payload) {
  const client = initSupabase();
  const { error } = await client.from("call_signals").insert({
    call_id: callId, sender_id: currentUser.id, recipient_id: recipientId, signal_type: type, payload
  });
  if (error) throw error;
}
async function createPeer(remoteId, callId, isVideo) {
  const client = initSupabase();
  peerConnection = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
  peerConnection.onicecandidate = e => {
    if (e.candidate) sendSignal(callId, remoteId, "ice", e.candidate.toJSON()).catch(err => setCallStatus(err.message));
  };
  peerConnection.ontrack = e => {
    const stream = e.streams[0];
    if (isVideo) { $("remoteVideo").srcObject = stream; $("remoteVideo").classList.remove("hidden"); }
    else { $("remoteAudio").srcObject = stream; }
  };
  peerConnection.onconnectionstatechange = () => {
    if (["connected"].includes(peerConnection?.connectionState)) { stopRing(); setCallStatus("Appel connecté."); }
    if (["failed","disconnected"].includes(peerConnection?.connectionState)) setCallStatus("Connexion interrompue. Vérifie le réseau.");
  };
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!isVideo });
  localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));
  return peerConnection;
}
async function startCall(isVideo = false) {
  const client = initSupabase();
  if (!client || !currentUser) return toast("Connecte-toi pour appeler.");
  const remoteId = $("callTarget").value.trim();
  if (!remoteId || remoteId === currentUser.id) return toast("Entre l'identifiant d'un autre utilisateur.");
  try {
    setCallStatus("Appel en cours…");
    const { data: call, error } = await client.from("calls").insert({
      caller_id: currentUser.id, receiver_id: remoteId, call_type: isVideo ? "video" : "audio", status: "ringing", room_id: crypto.randomUUID()
    }).select().single();
    if (error) throw error;
    activeCallId = call.id;
    await createPeer(remoteId, call.id, isVideo);
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    await sendSignal(call.id, remoteId, "offer", peerConnection.localDescription.toJSON());
    $("activeCallActions").classList.remove("hidden"); $("answerCall").classList.add("hidden");
    playRing();
    setCallStatus("Appel envoyé. En attente de réponse…");
  } catch (e) { cleanupCall(); setCallStatus(`Appel impossible : ${e.message}`); }
}
async function answerIncomingCall() {
  const client = initSupabase();
  if (!incomingCall || !currentUser) return;
  try {
    stopRing();
    activeCallId = incomingCall.callId;
    const { data: call } = await client.from("calls").select("call_type").eq("id", activeCallId).maybeSingle();
    const isVideo = call?.call_type === "video";
    await createPeer(incomingCall.callerId, activeCallId, isVideo);
    await peerConnection.setRemoteDescription(new RTCSessionDescription(incomingCall.offer));
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    await sendSignal(activeCallId, incomingCall.callerId, "answer", peerConnection.localDescription.toJSON());
    await client.from("calls").update({ status: "answered", answered_at: new Date().toISOString() }).eq("id", activeCallId);
    $("activeCallActions").classList.remove("hidden"); $("answerCall").classList.add("hidden");
    setCallStatus("Connexion à l'appel…");
    incomingCall = null;
  } catch (e) { setCallStatus(`Impossible de répondre : ${e.message}`); cleanupCall(); }
}
async function endCall() {
  const client = initSupabase();
  stopRing();
  if (currentCall || activeCallId) {
    try {
      const { data: call } = await client.from("calls").select("caller_id,receiver_id").eq("id", activeCallId).maybeSingle();
      const other = call?.caller_id === currentUser?.id ? call?.receiver_id : call?.caller_id;
      if (other) await sendSignal(activeCallId, other, "hangup", {});
      await client.from("calls").update({ status: "ended", ended_at: new Date().toISOString() }).eq("id", activeCallId);
    } catch (e) { console.warn(e); }
  }
  cleanupCall(); setCallStatus("Appel terminé.");
}
function cleanupCall() {
  stopRing();
  if (peerConnection) peerConnection.close();
  peerConnection = null;
  if (localStream) localStream.getTracks().forEach(t => t.stop());
  localStream = null;
  $("remoteAudio").srcObject = null; $("remoteVideo").srcObject = null; $("remoteVideo").classList.add("hidden");
  $("activeCallActions").classList.add("hidden"); $("answerCall").classList.remove("hidden");
  activeCallId = null; incomingCall = null; currentCall = null;
}
function switchCallTab(name) {
  document.querySelectorAll(".call-tab-content").forEach(el => el.classList.toggle("hidden", el.id !== `callTab-${name}`));
  document.querySelectorAll("[data-call-tab]").forEach(el => el.classList.toggle("active", el.dataset.callTab === name));
}
function setupEvents() {
  $("menuToggle").addEventListener("click", () => { $("drawer").classList.add("open"); $("drawerShade").classList.add("show"); });
  $("drawerShade").addEventListener("click", () => { $("drawer").classList.remove("open"); $("drawerShade").classList.remove("show"); });
  document.querySelectorAll("[data-page]").forEach(el => el.addEventListener("click", () => navigate(el.dataset.page)));
  $("chatForm").addEventListener("submit", handleChatSubmit);
  $("promptInput").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("chatForm").requestSubmit(); } });
  $("plusButton").addEventListener("click", () => $("fileInput").click());
  $("cameraButton").addEventListener("click", () => $("imageInput").click());
  $("fileInput").addEventListener("change", e => { selectedMedia = e.target.files[0]; if (selectedMedia) { $("promptInput").value += `\n[Fichier choisi : ${selectedMedia.name}]`; toast("Fichier sélectionné. L'envoi d'image au moteur IA doit être activé côté serveur."); } });
  $("imageInput").addEventListener("change", e => { selectedMedia = e.target.files[0]; if (selectedMedia) { $("promptInput").value += `\n[Photo choisie : ${selectedMedia.name}]`; toast("Photo sélectionnée."); } });
  $("micButton").addEventListener("click", () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return toast("La dictée vocale n'est pas disponible dans ce navigateur.");
    const recognition = new SpeechRecognition(); recognition.lang = "fr-FR"; recognition.onresult = e => $("promptInput").value = e.results[0][0].transcript; recognition.onerror = () => toast("La dictée n'a pas fonctionné."); recognition.start();
  });
  $("signInButton").addEventListener("click", signIn); $("signOutButton").addEventListener("click", signOut);
  $("testKeys").addEventListener("click", testKeys); $("postForm").addEventListener("submit", uploadPost);
  $("sendMessage").addEventListener("click", sendMessage);
  $("dialpad").addEventListener("click", e => { const digit = e.target.dataset.digit; if (digit) $("callTarget").value += digit; });
  $("audioCall").addEventListener("click", () => startCall(false)); $("videoCall").addEventListener("click", () => startCall(true));
  $("answerCall").addEventListener("click", answerIncomingCall); $("endCall").addEventListener("click", endCall);
  $("addFavorite").addEventListener("click", () => {
    const id = $("callTarget").value.trim(); if (!id) return toast("Entre d'abord un identifiant.");
    const list = favorites(); if (!list.includes(id)) list.push(id); saveLocal("maison_favorites", list); renderLocalLists(); toast("Ajouté aux favoris.");
  });
  $("saveContact").addEventListener("click", () => {
    const id = $("contactId").value.trim(); if (!id) return toast("Entre un identifiant.");
    const list = contacts(); if (!list.includes(id)) list.push(id); saveLocal("maison_contacts", list); $("contactId").value = ""; renderLocalLists(); toast("Contact enregistré sur cet appareil.");
  });
  document.querySelectorAll("[data-call-tab]").forEach(el => el.addEventListener("click", () => switchCallTab(el.dataset.callTab)));
  document.body.addEventListener("click", e => { const id = e.target.dataset.callId; if (id) { $("callTarget").value = id; startCall(false); } });
  $("studioSend").addEventListener("click", () => {
    const value = $("studioPrompt").value.trim();
    setText("studioResult", value ? `Consigne préparée :\n${value}\n\nTu peux maintenant la copier dans l'Assistant IA pour continuer.` : "Écris d'abord ton idée.");
  });
}
document.addEventListener("DOMContentLoaded", async () => {
  setupEvents();
  initSupabase();
  await restoreSession();
  renderLocalLists();
  if (MODE_TEST) console.info("LA MAISON UNIVERS AI : mode test activé.");
});
