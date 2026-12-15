
/* =====================================================
   LA MAISON UNIVERS AI — SCRIPT CORRIGÉ
   PARTIE 1/4 : CONFIGURATION, NAVIGATION, ASSISTANT
===================================================== */

"use strict";

// 1. CONFIGURATION
const SUPABASE_URL = "https://cewbsshgyaafoqmywbfd.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_0C2634cGa6sr-jhaMNxqng_1-d09c3M";
const AI_FUNCTION_URL = SUPABASE_URL + "/functions/v1/smooth-action";
const STORAGE_BUCKET = "community-media";

const SYSTEM_PROMPT = `
Tu es l'assistant officiel de LA MAISON UNIVERS AI,
créée par Mathias Diarra à Bamako, au Mali.
Réponds en français simple, avec précision et pédagogie.
Aide les utilisateurs à apprendre, comprendre, créer et résoudre
leurs problèmes. N'invente jamais des faits ni des sources.
`;

// 2. VARIABLES PRINCIPALES
let supabaseClient = null;
let currentUser = null;
let chatHistory = [];
let localStream = null;
let peerConnection = null;

// 3. OUTILS
const $ = id => document.getElementById(id);

function setText(id, message) {
  const element = $(id);
  if (element) element.textContent = message;
}

function notify(message) {
  const toast = $("toast");
  if (toast) {
    toast.textContent = message;
    toast.classList.add("show");
    window.setTimeout(() => toast.classList.remove("show"), 3500);
  } else {
    alert(message);
  }
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

// 4. INITIALISER SUPABASE
function initializeSupabase() {
  if (!window.supabase || !window.supabase.createClient) {
    notify("La bibliothèque Supabase n'est pas chargée.");
    return false;
  }

  try {
    supabaseClient = window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_ANON_KEY
    );
    return true;
  } catch (error) {
    console.error("Initialisation Supabase :", error);
    notify("Impossible d'initialiser Supabase.");
    return false;
  }
}

// 5. NAVIGATION ENTRE LES PAGES
function showPage(pageName) {
  const allowedPages = [
    "home", "community", "messages", "calls",
    "studio", "services", "account"
  ];

  if (!allowedPages.includes(pageName)) return;

  document.querySelectorAll(".page").forEach(page => {
    page.classList.toggle("active", page.id === "page-" + pageName);
  });

  document.querySelectorAll("[data-page]").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === pageName
    );
  });

  closeDrawer();

  if (pageName === "community") loadPosts();
  if (pageName === "messages") loadMyMessages();
  if (pageName === "account") updateAccountDisplay();
}

// 6. MENU LATÉRAL
function openDrawer() {
  $("drawer")?.classList.add("open");
  $("drawerShade")?.classList.add("visible");
}

function closeDrawer() {
  $("drawer")?.classList.remove("open");
  $("drawerShade")?.classList.remove("visible");
}

function toggleDrawer() {
  if ($("drawer")?.classList.contains("open")) {
    closeDrawer();
  } else {
    openDrawer();
  }
}

// 7. ASSISTANT IA : APPEL DE LA FONCTION SUPABASE
async function askMaisonAI(question) {
  const prompt = String(question || "").trim();

  if (!prompt) return "Écris une question pour commencer.";

  if (!supabaseClient) {
    return "La connexion Supabase n'est pas initialisée.";
  }

  try {
    const response = await fetch(AI_FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": "Bearer " + SUPABASE_ANON_KEY
      },
      body: JSON.stringify({
        question: prompt,
        message: prompt,
        systemPrompt: SYSTEM_PROMPT,
        history: chatHistory
      })
    });

    const raw = await response.text();
    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      console.error("Réponse IA non JSON :", raw);
      return "Le service IA a renvoyé une réponse illisible.";
    }

    if (!response.ok) {
      console.error("Erreur IA :", data);
      return data.error || data.message ||
        "Le service IA a rencontré une erreur.";
    }

    const answer =
      data.answer ||
      data.response ||
      data.text ||
      data.message ||
      data.result?.answer ||
      data.result?.text;

    if (typeof answer !== "string" || !answer.trim()) {
      console.error("Format de réponse IA inconnu :", data);
      return "Le service IA n'a pas renvoyé de réponse exploitable.";
    }

    chatHistory.push(
      { role: "user", content: prompt },
      { role: "assistant", content: answer }
    );

    chatHistory = chatHistory.slice(-20);
    return answer;

  } catch (error) {
    console.error("Connexion IA :", error);
    return "Impossible de joindre le service IA. Vérifie Internet.";
  }
}

// 8. AFFICHER LES MESSAGES DU CHAT
function addChatMessage(role, message) {
  const area = $("chatArea");
  if (!area) return;

  area.querySelector(".empty-hint")?.remove();

  const item = document.createElement("div");
  item.className = "chat-message " + role;
  item.textContent = message;
  area.appendChild(item);
  area.scrollTop = area.scrollHeight;
}

// 9. ENVOYER UNE QUESTION
async function handleChatSubmit(event) {
  event?.preventDefault();

  const input = $("promptInput");
  const button = $("chatForm")?.querySelector(
    'button[type="submit"]'
  );

  const question = input?.value.trim();
  if (!question) return;

  addChatMessage("user", question);
  input.value = "";

  if (button) button.disabled = true;

  const waiting = document.createElement("div");
  waiting.className = "chat-message assistant";
  waiting.textContent = "L'assistant réfléchit...";
  $("chatArea")?.appendChild(waiting);

  const answer = await askMaisonAI(question);
  waiting.textContent = answer;

  if (button) button.disabled = false;
  input?.focus();
     }
       
// =====================================================
// PARTIE 2/4 : COMPTE, CONNEXION ET TESTS
// =====================================================

// 10. RESTAURER LA SESSION UTILISATEUR
async function restoreSession() {
  if (!supabaseClient) return;

  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;

    currentUser = data.session?.user || null;
    updateAccountDisplay();

  } catch (error) {
    console.error("Restauration session :", error);
  }
}

// 11. AFFICHER LES INFORMATIONS DU COMPTE
function updateAccountDisplay() {
  setText(
    "userId",
    currentUser ? currentUser.id : "Non connecté"
  );

  setText(
    "authStatus",
    currentUser
      ? "Connecté : " + (currentUser.email || "")
      : "Tu n'es pas connecté."
  );
}

// 12. CONNEXION
async function handleSignIn() {
  const email = $("email")?.value.trim();
  const password = $("password")?.value;

  if (!email || !password) {
    setText("authStatus", "Entre ton adresse e-mail et ton mot de passe.");
    return;
  }

  setText("authStatus", "Connexion en cours...");

  try {
    const { data, error } =
      await supabaseClient.auth.signInWithPassword({
        email,
        password
      });

    if (error) throw error;

    currentUser = data.user;
    updateAccountDisplay();
    notify("Connexion réussie !");
  } catch (error) {
    console.error("Connexion :", error);
    setText("authStatus", "Erreur : " + error.message);
  }
}

// 13. DÉCONNEXION
async function handleSignOut() {
  if (!supabaseClient) return;

  try {
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;

    currentUser = null;
    updateAccountDisplay();
    notify("Tu es déconnecté.");

  } catch (error) {
    console.error("Déconnexion :", error);
    notify("Erreur de déconnexion : " + error.message);
  }
}

// 14. TESTER SUPABASE ET LE SERVICE IA
async function testKeys() {
  const results = $("keyResults");
  if (results) results.textContent = "Vérification en cours...";

  let supabaseOK = false;
  let aiOK = false;

  try {
    const { error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    supabaseOK = true;
  } catch (error) {
    console.error("Test Supabase :", error);
  }

  try {
    const answer = await askMaisonAI("Réponds simplement : Bonjour.");
    aiOK = !answer.startsWith("Impossible") &&
      !answer.startsWith("Le service IA") &&
      !answer.startsWith("La connexion Supabase");
  } catch (error) {
    console.error("Test IA :", error);
  }

  if (results) {
    results.textContent =
      "Supabase : " + (supabaseOK ? "Connexion réussie" : "Échec") +
      "\nAssistant IA : " + (aiOK ? "Réponse reçue" : "À vérifier");
  }
}

// 15. CHARGER LA BIOGRAPHIE DU CRÉATEUR
async function loadCreatorBio() {
  const fallback =
    "LA MAISON UNIVERS AI a été créée par Mathias Diarra à Bamako, au Mali, en 2026.";

  setText("creatorBio", fallback);
  setText("creatorStatus", "Biographie de présentation.");

  // Le schéma des colonnes de la table du fondateur
  // devra être vérifié avant de lire les données réelles.
}

// 16. ÉCOUTER LES CHANGEMENTS DE SESSION
function watchAuthChanges() {
  if (!supabaseClient) return;

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    currentUser = session?.user || null;
    updateAccountDisplay();
  });
}

// 17. CRÉER UN COMPTE
// Le formulaire d'inscription n'existe pas encore dans index.html.
async function createAccount(email, password, profile = {}) {
  if (!email || !password) {
    return { success: false, message: "E-mail et mot de passe obligatoires." };
  }

  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email,
      password,
      options: {
        data: {
          first_name: profile.first_name || "",
          last_name: profile.last_name || "",
          country: profile.country || "",
          phone: profile.phone || "",
          address: profile.address || ""
        }
      }
    });

    if (error) throw error;

    currentUser = data.user || null;
    updateAccountDisplay();

    return {
      success: true,
      message: data.session
        ? "Compte créé et connecté."
        : "Compte créé. Vérifie ton e-mail."
    };

  } catch (error) {
    console.error("Création compte :", error);
    return { success: false, message: error.message };
  }
       }

// =====================================================
// PARTIE 3/4 : COMMUNAUTÉ, MESSAGES, APPELS ET STUDIO
// =====================================================

// 18. CHARGER LES PUBLICATIONS
async function loadPosts() {
  const list = $("postsList");
  if (!list || !supabaseClient) return;

  list.textContent = "Chargement des publications...";

  try {
    const { data, error } = await supabaseClient
      .from("posts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) throw error;

    list.replaceChildren();

    if (!data?.length) {
      list.textContent = "Aucune publication pour le moment.";
      return;
    }

    data.forEach(post => {
      const card = document.createElement("article");
      card.className = "panel";

      const content = document.createElement("p");
      content.textContent = post.content || "";

      card.appendChild(content);

      if (post.media_url) {
        let media;

        if (post.media_type === "video") {
          media = document.createElement("video");
          media.controls = true;
        } else {
          media = document.createElement("img");
          media.alt = "Publication";
        }

        media.src = post.media_url;
        media.style.maxWidth = "100%";
        card.appendChild(media);
      }

      list.appendChild(card);
    });

  } catch (error) {
    console.error("Chargement publications :", error);
    list.textContent = "Impossible de charger les publications : " +
      error.message;
  }
}

// 19. PUBLIER UNE PHOTO OU UNE VIDÉO
async function handlePostSubmit(event) {
  event.preventDefault();

  if (!currentUser) {
    setText("postStatus", "Connecte-toi avant de publier.");
    return;
  }

  const file = $("postMedia")?.files?.[0];
  const content = $("postText")?.value.trim() || "";

  if (!file) {
    setText("postStatus", "Choisis une photo ou une vidéo.");
    return;
  }

  setText("postStatus", "Publication en cours...");

  try {
    const extension = file.name.split(".").pop() || "file";
    const path = currentUser.id + "/" + Date.now() + "." + extension;

    const { error: uploadError } = await supabaseClient.storage
      .from(STORAGE_BUCKET)
      .upload(path, file, { upsert: false });

    if (uploadError) throw uploadError;

    const { data: urlData } = supabaseClient.storage
      .from(STORAGE_BUCKET)
      .getPublicUrl(path);

    const mediaType = file.type.startsWith("video/")
      ? "video"
      : "image";

    const { error: postError } = await supabaseClient
      .from("posts")
      .insert({
        user_id: currentUser.id,
        content,
        media_url: urlData.publicUrl,
        media_type: mediaType
      });

    if (postError) throw postError;

    $("postForm")?.reset();
    setText("postStatus", "Publication envoyée !");
    await loadPosts();

  } catch (error) {
    console.error("Publication :", error);
    setText(
      "postStatus",
      "Échec : " + error.message +
      ". Vérifie le bucket community-media et les règles Storage."
    );
  }
}

// 20. MESSAGES
async function sendUserMessage() {
  if (!currentUser) {
    setText("messageStatus", "Connecte-toi pour envoyer un message.");
    return;
  }

  const recipient = $("messageRecipient")?.value.trim();
  const content = $("messageText")?.value.trim();

  if (!recipient || !content) {
    setText("messageStatus", "Remplis le destinataire et le message.");
    return;
  }

  try {
    const { error } = await supabaseClient
      .from("messages")
      .insert({
        sender_id: currentUser.id,
        recipient_id: recipient,
        content
      });

    if (error) throw error;

    $("messageText").value = "";
    setText("messageStatus", "Message envoyé.");
    await loadMyMessages();

  } catch (error) {
    console.error("Envoi message :", error);
    setText(
      "messageStatus",
      "Envoi impossible : " + error.message +
      ". Vérifie les colonnes de la table messages."
    );
  }
}

// 21. CHARGER LES MESSAGES
async function loadMyMessages() {
  const list = $("messagesList");
  if (!list) return;

  if (!currentUser) {
    list.textContent = "Connecte-toi pour consulter tes messages.";
    return;
  }

  list.textContent =
    "Saisis l'identifiant d'un utilisateur pour afficher votre conversation.";

  // La lecture des conversations dépend du schéma exact
  // et des règles RLS de ta table messages.
}

// 22. FAVORIS LOCAUX
function getFavorites() {
  try {
    return JSON.parse(localStorage.getItem("maison_favorites") || "[]");
  } catch {
    return [];
  }
}

function saveFavorite() {
  const id = $("callTarget")?.value.trim();

  if (!id) {
    notify("Entre d'abord l'identifiant du contact.");
    return;
  }

  const favorites = getFavorites();

  if (!favorites.includes(id)) {
    favorites.push(id);
    localStorage.setItem(
      "maison_favorites",
      JSON.stringify(favorites)
    );
  }

  renderFavorites();
  notify("Contact ajouté aux favoris sur cet appareil.");
}

function renderFavorites() {
  const list = $("favoritesList");
  if (!list) return;

  list.replaceChildren();

  getFavorites().forEach(id => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "secondary-button";
    item.textContent = id;

    item.addEventListener("click", () => {
      $("callTarget").value = id;
      $("callTab-keypad")?.classList.remove("hidden");
      $("callTab-favorites")?.classList.add("hidden");
    });

    list.appendChild(item);
  });

  if (!list.children.length) {
    list.textContent = "Aucun favori enregistré.";
  }
}

// 23. ONGLETS DES APPELS
function showCallTab(name) {
  document.querySelectorAll(".call-tab-content").forEach(tab => {
    tab.classList.toggle(
      "hidden",
      tab.id !== "callTab-" + name
    );
  });

  document.querySelectorAll("[data-call-tab]").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.callTab === name
    );
  });
}

// 24. PRÉPARER LE MICROPHONE ET LA CAMÉRA
async function prepareLocalCall(videoEnabled) {
  if (!currentUser) {
    setText("callStatus", "Connecte-toi avant de préparer un appel.");
    return;
  }

  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: Boolean(videoEnabled)
    });

    setText(
      "callStatus",
      "Microphone " + (videoEnabled ? "et caméra" : "") +
      " autorisés. La connexion avec le destinataire reste à établir."
    );

  } catch (error) {
    console.error("Accès microphone/caméra :", error);
    setText("callStatus", "Accès refusé ou indisponible : " + error.message);
  }
}

// 25. TERMINER LES MÉDIAS LOCAUX
function stopLocalCall() {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }

  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }

  const remoteAudio = $("remoteAudio");
  const remoteVideo = $("remoteVideo");

  if (remoteAudio) remoteAudio.srcObject = null;
  if (remoteVideo) remoteVideo.srcObject = null;

  setText("callStatus", "Médias locaux arrêtés.");
}

// 26. STUDIO : PRÉPARER UNE IDÉE AVEC L'IA
async function prepareStudioIdea() {
  const prompt = $("studioPrompt")?.value.trim();

  if (!prompt) {
    setText("studioResult", "Décris ton idée avant de continuer.");
    return;
  }

  const button = $("studioSend");
  if (button) button.disabled = true;

  setText("studioResult", "Préparation de ton idée...");

  const result = await askMaisonAI(
    "Aide-moi à transformer cette idée en projet clair, " +
    "avec des étapes concrètes : " + prompt
  );

  setText("studioResult", result);

  if (button) button.disabled = false;
       }
   
// =====================================================
// PARTIE 4/4 : BRANCHEMENT DES BOUTONS ET DÉMARRAGE
// =====================================================

// 27. DICTÉE VOCALE
function startVoiceInput() {
  const SpeechAPI =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechAPI) {
    notify("La dictée vocale n'est pas disponible dans ce navigateur.");
    return;
  }

  const recognition = new SpeechAPI();
  recognition.lang = "fr-FR";
  recognition.interimResults = false;

  recognition.onresult = event => {
    const transcript = event.results[0][0].transcript;
    const input = $("promptInput");

    if (input) {
      input.value = (input.value + " " + transcript).trim();
      input.focus();
    }
  };

  recognition.onerror = event => {
    notify("Erreur de dictée : " + event.error);
  };

  recognition.start();
}

// 28. CLAVIER DES APPELS
function connectDialpad() {
  $("dialpad")?.addEventListener("click", event => {
    const button = event.target.closest("[data-digit]");
    if (!button) return;

    const input = $("callTarget");
    if (input) input.value += button.dataset.digit;
  });
}

// 29. ENREGISTRER UN CONTACT SUR CET APPAREIL
function saveContact() {
  const input = $("contactId");
  const id = input?.value.trim();

  if (!id) {
    notify("Entre l'identifiant du contact.");
    return;
  }

  const contacts = JSON.parse(
    localStorage.getItem("maison_contacts") || "[]"
  );

  if (!contacts.includes(id)) contacts.push(id);

  localStorage.setItem(
    "maison_contacts",
    JSON.stringify(contacts)
  );

  renderContacts();
  input.value = "";
  notify("Contact enregistré sur cet appareil.");
}

function renderContacts() {
  const list = $("contactsList");
  if (!list) return;

  list.replaceChildren();

  let contacts = [];

  try {
    contacts = JSON.parse(
      localStorage.getItem("maison_contacts") || "[]"
    );
  } catch {
    contacts = [];
  }

  if (!contacts.length) {
    list.textContent = "Aucun contact enregistré.";
    return;
  }

  contacts.forEach(id => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-button";
    button.textContent = id;

    button.addEventListener("click", () => {
      $("callTarget").value = id;
      showCallTab("keypad");
    });

    list.appendChild(button);
  });
}

// 30. CONNECTER TOUS LES ÉVÉNEMENTS
function connectInterfaceEvents() {

  // Navigation : menu latéral, avatar et barre du bas
  document.querySelectorAll("[data-page]").forEach(button => {
    button.addEventListener("click", () => {
      showPage(button.dataset.page);
    });
  });

  $("menuToggle")?.addEventListener("click", toggleDrawer);
  $("drawerShade")?.addEventListener("click", closeDrawer);

  // Assistant IA
  $("chatForm")?.addEventListener("submit", handleChatSubmit);

  $("micButton")?.addEventListener("click", startVoiceInput);

  $("plusButton")?.addEventListener("click", () => {
    $("fileInput")?.click();
  });

  $("cameraButton")?.addEventListener("click", () => {
    $("imageInput")?.click();
  });

  $("imageInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (file) notify("Image sélectionnée : " + file.name +
      ". L'analyse d'image n'est pas encore configurée.");
  });

  $("fileInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (file) notify("Fichier sélectionné : " + file.name);
  });

  // Compte
  $("signInButton")?.addEventListener("click", handleSignIn);
  $("signOutButton")?.addEventListener("click", handleSignOut);
  $("testKeys")?.addEventListener("click", testKeys);

  // Communauté
  $("postForm")?.addEventListener("submit", handlePostSubmit);

  // Messages
  $("sendMessage")?.addEventListener("click", sendUserMessage);

  // Appels
  document.querySelectorAll("[data-call-tab]").forEach(button => {
    button.addEventListener("click", () => {
      showCallTab(button.dataset.callTab);
    });
  });

  connectDialpad();

  $("audioCall")?.addEventListener("click", () => {
    prepareLocalCall(false);
  });

  $("videoCall")?.addEventListener("click", () => {
    prepareLocalCall(true);
  });

  $("endCall")?.addEventListener("click", stopLocalCall);

  $("answerCall")?.addEventListener("click", () => {
    notify("La réception réelle des appels nécessite encore la signalisation entre utilisateurs.");
  });

  $("addFavorite")?.addEventListener("click", saveFavorite);
  $("saveContact")?.addEventListener("click", saveContact);

  // Studio
  $("studioSend")?.addEventListener("click", prepareStudioIdea);
}

// 31. DÉMARRAGE DE L'APPLICATION
async function startMaisonUniversAI() {
  const initialized = initializeSupabase();

  connectInterfaceEvents();

  renderFavorites();
  renderContacts();
  loadCreatorBio();

  if (!initialized) {
    setText("authStatus", "Supabase n'est pas disponible.");
    return;
  }

  await restoreSession();
  watchAuthChanges();

  showPage("home");

  if (currentUser) {
    notify("Bienvenue dans LA MAISON UNIVERS AI !");
  } else {
    notify("Bienvenue ! Connecte-toi pour accéder à ton compte.");
  }
}

// 32. LANCEMENT AUTOMATIQUE
if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    startMaisonUniversAI
  );
} else {
  startMaisonUniversAI();
}

// =====================================================
// FIN DU FICHIER script.js
// LA MAISON UNIVERS AI
// =====================================================
