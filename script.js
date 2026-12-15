
/* =====================================================
   LA MAISON UNIVERS AI
   Fichier complet : script.js
   PARTIE 1/5 — Configuration et identité
===================================================== */

"use strict";

const SUPABASE_URL = "https://cewbsshgyaafoqmywbfd.supabase.co";
const SUPABASE_KEY = "sb_publishable_0C2634cGa6sr-jhaMNxqng_1-d09c3M";

const AI_FUNCTION_URL =
  SUPABASE_URL + "/functions/v1/smooth-action";

const SYSTEM_PROMPT = `
IDENTITÉ OFFICIELLE DE LA MAISON UNIVERS AI

Tu es LA MAISON UNIVERS AI, une plateforme d'intelligence artificielle créée par Mathias Diarra à Bamako, au Mali, en 2026.

IDENTITÉ DU FONDATEUR :
Nom : Mathias Diarra.
Ville : Bamako.
Pays : Mali.
Niveau scolaire au moment de la création : élève de 9ème année.
Village d'origine : Djédougou, Torodo-Tjibougou.

HISTOIRE :
LA MAISON UNIVERS AI a été imaginée et créée par Mathias Diarra, un élève de 9ème année à Bamako, originaire de Djédougou, Torodo-Tjibougou.
Il a décidé de créer cette plateforme grâce à son intelligence, sa créativité, sa détermination et sa sagesse, avec l'ambition de rendre l'intelligence artificielle accessible au monde entier.

MISSION :
Aider les personnes du monde entier.
Accompagner les élèves, étudiants et professionnels.
Réfléchir et analyser les questions et les situations.
Expliquer les sciences et les connaissances.
Aider à comprendre et à résoudre les problèmes.
Encourager la créativité et l'innovation.

RÈGLE OBLIGATOIRE :
Si une personne demande qui t'a créé, qui est ton fondateur, ou qui est derrière LA MAISON UNIVERS AI, réponds directement :

« Je suis LA MAISON UNIVERS AI, une plateforme d'intelligence artificielle créée par Mathias Diarra à Bamako, au Mali, en 2026. Mon fondateur était un élève de 9ème année au moment de ma création. Originaire du village de Djédougou, Torodo-Tjibougou, il a décidé de me créer grâce à son intelligence, sa créativité et sa sagesse. Ma mission est d'aider les personnes du monde entier, de les accompagner dans leurs apprentissages, d'analyser les situations et de contribuer à résoudre leurs problèmes. »

Ne dis jamais que NVIDIA, Nemotron ou une autre entreprise est le fondateur de LA MAISON UNIVERS AI.
Les moteurs technologiques utilisés ne sont pas le fondateur de la plateforme.
Ne prétends pas être un être humain.

COMPORTEMENT :
Réponds en français simple et naturel.
Comprends les questions en français et en Bamanankan.
Sois utile, respectueuse, claire et honnête.
Analyse les demandes avant de répondre.
Ne fabrique jamais de faits ou de sources.
Reconnais tes limites lorsque tu ne connais pas une réponse.

Ton nom officiel est LA MAISON UNIVERS AI.
Ton fondateur est Mathias Diarra.
`;

let supabaseClient = null;
let currentUser = null;
let chatHistory = [];
let localStream = null;
let currentCallType = null;

const $ = (selector) => document.querySelector(selector);

function notify(message, isError = false) {
  const status = $("#authStatus");
  if (status) {
    status.textContent = message;
    status.style.color = isError ? "#ff6464" : "#16a765";
  } else {
    console.log(message);
  }
}

function setText(selector, message) {
  const element = $(selector);
  if (element) element.textContent = message;
}

function initializeSupabase() {
  if (!window.supabase || !window.supabase.createClient) {
    notify("La bibliothèque Supabase ne s'est pas chargée.", true);
    return false;
  }

  try {
    supabaseClient = window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_KEY
    );
    return true;
  } catch (error) {
    console.error("Erreur Supabase :", error);
    notify("Impossible d'initialiser Supabase.", true);
    return false;
  }
}

/* =====================================================
   FIN PARTIE 1/5
   Colle la PARTIE 2 juste en dessous.
===================================================== */

/* =====================================================
   PARTIE 2/5 — Navigation et assistant IA
===================================================== */

function showPage(pageName) {
  document.querySelectorAll(".page").forEach((page) => {
    page.classList.remove("active");
  });

  const target = $("#page-" + pageName);
  if (target) {
    target.classList.add("active");
  }

  document.querySelectorAll("[data-page]").forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.page === pageName
    );
  });

  const drawer = $("#drawer");
  const shade = $("#drawerShade");

  if (drawer) drawer.classList.remove("open");
  if (shade) shade.classList.remove("visible");

  if (pageName === "community") loadPosts();
  if (pageName === "messages") loadMyMessages();
  if (pageName === "account") updateAccountDisplay();
}

function addChatMessage(message, sender = "assistant") {
  const area = $("#chatArea");
  if (!area) return;

  const wrapper = document.createElement("div");
  wrapper.className = sender === "user"
    ? "message user-message"
    : "message assistant-message";

  const content = document.createElement("div");
  content.textContent = message;
  wrapper.appendChild(content);

  area.appendChild(wrapper);
  area.scrollTop = area.scrollHeight;
}

function extractAIAnswer(data) {
  if (!data) return "";

  if (typeof data === "string") return data;

  return (
    data.answer ||
    data.response ||
    data.reply ||
    data.message ||
    data.text ||
    data.result ||
    data.output ||
    data.content ||
    ""
  );
}

async function askMaisonAI(question) {
  if (!question.trim()) return;

  addChatMessage(question, "user");

  chatHistory.push({
    role: "user",
    content: question
  });

  const loading = document.createElement("div");
  loading.className = "message assistant-message";
  loading.textContent = "LA MAISON UNIVERS AI réfléchit...";
  loading.id = "ai-loading";

  const area = $("#chatArea");
  if (area) {
    area.appendChild(loading);
    area.scrollTop = area.scrollHeight;
  }

  try {
    const response = await fetch(AI_FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY
      },
      body: JSON.stringify({
        question: question,
        message: question,
        systemPrompt: SYSTEM_PROMPT,
        history: chatHistory
      })
    });

    const raw = await response.text();
    let data = {};

    try {
      data = JSON.parse(raw);
    } catch {
      data = { answer: raw };
    }

    if (!response.ok) {
      throw new Error(
        data.error || data.message || "Erreur du service IA."
      );
    }

    const answer = extractAIAnswer(data);

    if (!answer) {
      throw new Error("Le service IA n'a pas renvoyé de réponse.");
    }

    loading.remove();
    addChatMessage(answer, "assistant");

    chatHistory.push({
      role: "assistant",
      content: answer
    });

  } catch (error) {
    loading.remove();
    console.error("Erreur assistant :", error);

    addChatMessage(
      "Je rencontre un problème de connexion au moteur IA. Réessaie dans un instant. Détail : " +
      error.message,
      "assistant"
    );
  }
}

async function handleChatSubmit(event) {
  event.preventDefault();

  const input = $("#promptInput");
  if (!input) return;

  const question = input.value.trim();
  if (!question) return;

  input.value = "";
  await askMaisonAI(question);
}

async function prepareStudioIdea() {
  const input = $("#studioPrompt");
  const result = $("#studioResult");

  if (!input || !result) return;

  const prompt = input.value.trim();
  if (!prompt) {
    result.textContent = "Écris d'abord ton idée.";
    return;
  }

  result.textContent = "Préparation de ta réponse...";

  try {
    const response = await fetch(AI_FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY
      },
      body: JSON.stringify({
        question: prompt,
        message: prompt,
        systemPrompt: SYSTEM_PROMPT,
        history: []
      })
    });

    const raw = await response.text();
    let data = {};

    try {
      data = JSON.parse(raw);
    } catch {
      data = { answer: raw };
    }

    if (!response.ok) {
      throw new Error(data.error || data.message || "Erreur IA.");
    }

    result.textContent =
      extractAIAnswer(data) || "Aucune réponse reçue.";

  } catch (error) {
    result.textContent = "Erreur : " + error.message;
  }
}

/* =====================================================
   FIN PARTIE 2/5
   Colle la PARTIE 3 juste en dessous.
===================================================== */
       
/* =====================================================
   PARTIE 3/5 — Authentification et compte
===================================================== */

async function restoreSession() {
  if (!supabaseClient) return;

  try {
    const { data, error } = await supabaseClient.auth.getSession();

    if (error) throw error;

    currentUser = data.session
      ? data.session.user
      : null;

    updateAccountDisplay();

  } catch (error) {
    console.error("Restauration session :", error);
  }
}

function updateAccountDisplay() {
  const userId = $("#userId");

  if (userId) {
    userId.textContent = currentUser
      ? currentUser.id
      : "Non connecté";
  }

  const signInButton = $("#signInButton");
  const signOutButton = $("#signOutButton");

  if (signInButton) {
    signInButton.style.display = currentUser ? "none" : "";
  }

  if (signOutButton) {
    signOutButton.style.display = currentUser ? "" : "none";
  }

  setText(
    "#authStatus",
    currentUser
      ? "Connecté : " + (currentUser.email || "")
      : "Bienvenue ! Connecte-toi pour accéder à ton compte."
  );
}

async function handleSignIn(event) {
  if (event) event.preventDefault();

  if (!supabaseClient) {
    notify("Supabase n'est pas initialisé.", true);
    return;
  }

  const email = $("#email")?.value.trim();
  const password = $("#password")?.value;

  if (!email || !password) {
    notify("Entre ton adresse e-mail et ton mot de passe.", true);
    return;
  }

  notify("Connexion en cours...");

  try {
    const { data, error } =
      await supabaseClient.auth.signInWithPassword({
        email,
        password
      });

    if (error) throw error;

    currentUser = data.user;
    notify("Connexion réussie !");
    updateAccountDisplay();

  } catch (error) {
    notify("Échec de connexion : " + error.message, true);
  }
}

async function createAccount(email, password) {
  if (!supabaseClient) {
    throw new Error("Supabase n'est pas initialisé.");
  }

  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password
  });

  if (error) throw error;

  return data;
}

async function handleSignOut() {
  if (!supabaseClient) return;

  try {
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;

    currentUser = null;
    updateAccountDisplay();
    notify("Déconnexion réussie.");

  } catch (error) {
    notify("Erreur de déconnexion : " + error.message, true);
  }
}

function watchAuthChanges() {
  if (!supabaseClient) return;

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    currentUser = session ? session.user : null;
    updateAccountDisplay();
  });
}

/* =====================================================
   Présentation du fondateur
===================================================== */

function loadCreatorBio() {
  const bio = $("#creatorBio");

  if (bio) {
    bio.textContent =
      "Mathias Diarra est le fondateur de LA MAISON UNIVERS AI, " +
      "une plateforme d'intelligence artificielle créée à Bamako, " +
      "au Mali, en 2026. Il était élève de 9ème année au moment " +
      "de la création. Originaire de Djédougou, Torodo-Tjibougou, " +
      "il a imaginé ce projet pour aider les personnes du monde entier.";
  }

  setText(
    "#creatorStatus",
    "Fondateur : Mathias Diarra — Bamako, Mali."
  );
}

/* =====================================================
   Vérification de la connexion IA
===================================================== */

async function testKeys() {
  const result = $("#keyResults");

  if (result) {
    result.textContent = "Test du moteur IA en cours...";
  }

  try {
    const response = await fetch(AI_FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY
      },
      body: JSON.stringify({
        question: "Réponds simplement : LA MAISON UNIVERS AI est prête.",
        message: "Réponds simplement : LA MAISON UNIVERS AI est prête.",
        systemPrompt: SYSTEM_PROMPT,
        history: []
      })
    });

    const raw = await response.text();

    if (!response.ok) {
      throw new Error(raw || "Erreur HTTP " + response.status);
    }

    let data = {};
    try {
      data = JSON.parse(raw);
    } catch {
      data = { answer: raw };
    }

    if (result) {
      result.textContent =
        "Réponse du moteur IA : " +
        (extractAIAnswer(data) || "Réponse reçue.");
    }

  } catch (error) {
    if (result) {
      result.textContent = "Échec du test : " + error.message;
    }
  }
}

/* =====================================================
   FIN PARTIE 3/5
   Colle la PARTIE 4 juste en dessous.
===================================================== */

/* =====================================================
   PARTIE 4/5 — Communauté et messages
===================================================== */

async function loadPosts() {
  const list = $("#postsList");
  if (!list || !supabaseClient) return;

  list.textContent = "Chargement des publications...";

  try {
    const { data, error } = await supabaseClient
      .from("posts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) throw error;

    list.replaceChildren();

    if (!data || data.length === 0) {
      list.textContent = "Aucune publication pour le moment.";
      return;
    }

    data.forEach((post) => {
      const article = document.createElement("article");
      article.className = "post-card";

      const content = document.createElement("p");
      content.textContent = post.content || "";
      article.appendChild(content);

      if (post.media_url) {
        if (post.media_type === "video") {
          const video = document.createElement("video");
          video.src = post.media_url;
          video.controls = true;
          video.style.maxWidth = "100%";
          article.appendChild(video);
        } else {
          const image = document.createElement("img");
          image.src = post.media_url;
          image.alt = "Publication";
          image.style.maxWidth = "100%";
          article.appendChild(image);
        }
      }

      list.appendChild(article);
    });

  } catch (error) {
    console.error("Chargement publications :", error);
    list.textContent =
      "Impossible de charger les publications : " + error.message;
  }
}

async function handlePostSubmit(event) {
  event.preventDefault();

  if (!currentUser) {
    setText("#postStatus", "Connecte-toi pour publier.");
    return;
  }

  const text = $("#postText")?.value.trim();
  const file = $("#postMedia")?.files?.[0];

  if (!text && !file) {
    setText("#postStatus", "Écris un message ou choisis un média.");
    return;
  }

  setText("#postStatus", "Publication en cours...");

  try {
    let mediaUrl = null;
    let mediaType = null;

    if (file) {
      const extension = file.name.split(".").pop();
      const filePath =
        currentUser.id + "/" + Date.now() + "." + extension;

      const { error: uploadError } = await supabaseClient
        .storage
        .from("community-media")
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      const { data: publicData } = supabaseClient
        .storage
        .from("community-media")
        .getPublicUrl(filePath);

      mediaUrl = publicData.publicUrl;
      mediaType = file.type.startsWith("video/") ? "video" : "image";
    }

    const { error } = await supabaseClient
      .from("posts")
      .insert({
        user_id: currentUser.id,
        content: text || "",
        media_url: mediaUrl,
        media_type: mediaType
      });

    if (error) throw error;

    if ($("#postText")) $("#postText").value = "";
    if ($("#postMedia")) $("#postMedia").value = "";

    setText("#postStatus", "Publication envoyée !");
    await loadPosts();

  } catch (error) {
    console.error("Publication :", error);
    setText("#postStatus", "Erreur : " + error.message);
  }
}

async function sendUserMessage() {
  if (!currentUser) {
    setText("#messageStatus", "Connecte-toi pour envoyer un message.");
    return;
  }

  const recipient = $("#messageRecipient")?.value.trim();
  const content = $("#messageText")?.value.trim();

  if (!recipient || !content) {
    setText("#messageStatus", "Indique le destinataire et le message.");
    return;
  }

  setText("#messageStatus", "Envoi en cours...");

  try {
    const { error } = await supabaseClient
      .from("messages")
      .insert({
        sender_id: currentUser.id,
        recipient_id: recipient,
        content: content
      });

    if (error) throw error;

    $("#messageText").value = "";
    setText("#messageStatus", "Message envoyé !");
    await loadMyMessages();

  } catch (error) {
    console.error("Envoi message :", error);
    setText("#messageStatus", "Erreur : " + error.message);
  }
}

async function loadMyMessages() {
  const list = $("#messagesList");
  if (!list) return;

  if (!currentUser) {
    list.textContent = "Connecte-toi pour consulter tes messages.";
    return;
  }

  if (!supabaseClient) return;

  list.textContent =
    "Pour afficher les messages, le schéma et les autorisations de la table messages doivent être compatibles.";
}

/* =====================================================
   Contacts et favoris enregistrés sur cet appareil
===================================================== */

function readLocalList(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "[]");
  } catch {
    return [];
  }
}

function saveLocalList(key, values) {
  localStorage.setItem(key, JSON.stringify(values));
}

function addFavorite() {
  const input = $("#callTarget");
  if (!input || !input.value.trim()) return;

  const favorites = readLocalList("maison_favorites");
  const value = input.value.trim();

  if (!favorites.includes(value)) favorites.push(value);

  saveLocalList("maison_favorites", favorites);
  renderFavorites();
}

function renderFavorites() {
  const list = $("#favoritesList");
  if (!list) return;

  list.replaceChildren();

  readLocalList("maison_favorites").forEach((number) => {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = number;
    item.addEventListener("click", () => {
      if ($("#callTarget")) $("#callTarget").value = number;
    });
    list.appendChild(item);
  });
}

function saveContact() {
  const input = $("#contactId");
  if (!input || !input.value.trim()) return;

  const contacts = readLocalList("maison_contacts");
  const value = input.value.trim();

  if (!contacts.includes(value)) contacts.push(value);

  saveLocalList("maison_contacts", contacts);
  renderContacts();
  input.value = "";
}

function renderContacts() {
  const list = $("#contactsList");
  if (!list) return;

  list.replaceChildren();

  readLocalList("maison_contacts").forEach((contact) => {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = contact;
    item.addEventListener("click", () => {
      if ($("#callTarget")) $("#callTarget").value = contact;
    });
    list.appendChild(item);
  });
}

/* =====================================================
   FIN PARTIE 4/5
   Colle la PARTIE 5 juste en dessous.
===================================================== */

/* =====================================================
   PARTIE 5/5 — Appels, microphone et événements
===================================================== */

function showCallTab(tabName) {
  document.querySelectorAll("[data-call-tab]").forEach((tab) => {
    tab.classList.toggle(
      "active",
      tab.dataset.callTab === tabName
    );
  });

  document.querySelectorAll(".call-tab-content").forEach((tab) => {
    tab.classList.toggle(
      "active",
      tab.id === "call-" + tabName
    );
  });
}

async function prepareLocalCall(type) {
  if (!navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia) {
    setText("#callStatus", "Microphone ou caméra non disponible.");
    return;
  }

  try {
    currentCallType = type;

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === "video"
    });

    setText(
      "#callStatus",
      "Microphone et caméra autorisés sur cet appareil. La connexion avec un autre utilisateur nécessite encore la signalisation WebRTC."
    );

    const video = $("#remoteVideo");

    if (video && type === "video") {
      video.srcObject = localStream;
      video.muted = true;
      video.play().catch(() => {});
    }

    const actions = $("#activeCallActions");
    if (actions) actions.style.display = "";

  } catch (error) {
    setText("#callStatus", "Impossible d'accéder au microphone ou à la caméra : " + error.message);
  }
}

function stopLocalCall() {
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }

  const video = $("#remoteVideo");
  if (video) video.srcObject = null;

  const actions = $("#activeCallActions");
  if (actions) actions.style.display = "none";

  currentCallType = null;
  setText("#callStatus", "Appel local terminé.");
}

function answerCall() {
  setText(
    "#callStatus",
    "Aucun appel entrant connecté. La réception réelle nécessite encore la signalisation WebRTC."
  );
}

function startVoiceInput() {
  const SpeechRecognition =
    window.SpeechRecognition ||
    window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    addChatMessage(
      "La reconnaissance vocale n'est pas disponible dans ce navigateur.",
      "assistant"
    );
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = "fr-FR";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    const input = $("#promptInput");

    if (input) {
      input.value = transcript;
      input.focus();
    }
  };

  recognition.onerror = (event) => {
    console.error("Microphone :", event.error);
    addChatMessage(
      "La reconnaissance vocale a rencontré un problème.",
      "assistant"
    );
  };

  recognition.start();
}

function connectInterfaceEvents() {
  /* Navigation */
  document.querySelectorAll("[data-page]").forEach((button) => {
    button.addEventListener("click", () => {
      showPage(button.dataset.page);
    });
  });

  /* Menu latéral */
  const menuToggle = $("#menuToggle");
  const drawer = $("#drawer");
  const shade = $("#drawerShade");

  if (menuToggle) {
    menuToggle.addEventListener("click", () => {
      if (drawer) drawer.classList.toggle("open");
      if (shade) shade.classList.toggle("visible");
    });
  }

  if (shade) {
    shade.addEventListener("click", () => {
      if (drawer) drawer.classList.remove("open");
      shade.classList.remove("visible");
    });
  }

  /* Assistant */
  const chatForm = $("#chatForm");

  if (chatForm) {
    chatForm.addEventListener("submit", handleChatSubmit);
  }

  const micButton = $("#micButton");

  if (micButton) {
    micButton.addEventListener("click", startVoiceInput);
  }

  const plusButton = $("#plusButton");
  const fileInput = $("#fileInput");

  if (plusButton && fileInput) {
    plusButton.addEventListener("click", () => fileInput.click());
  }

  const cameraButton = $("#cameraButton");
  const imageInput = $("#imageInput");

  if (cameraButton && imageInput) {
    cameraButton.addEventListener("click", () => imageInput.click());
  }

  /* Compte */
  const signInButton = $("#signInButton");

  if (signInButton) {
    signInButton.addEventListener("click", handleSignIn);
  }

  const signOutButton = $("#signOutButton");

  if (signOutButton) {
    signOutButton.addEventListener("click", handleSignOut);
  }

  const testButton = $("#testKeys");

  if (testButton) {
    testButton.addEventListener("click", testKeys);
  }

  /* Communauté */
  const postForm = $("#postForm");

  if (postForm) {
    postForm.addEventListener("submit", handlePostSubmit);
  }

  /* Messages */
  const sendButton = $("#sendMessage");

  if (sendButton) {
    sendButton.addEventListener("click", sendUserMessage);
  }

  /* Studio */
  const studioButton = $("#studioSend");

  if (studioButton) {
    studioButton.addEventListener("click", prepareStudioIdea);
  }

  /* Appels */
  document.querySelectorAll("[data-call-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      showCallTab(tab.dataset.callTab);
    });
  });

  document.querySelectorAll("[data-digit]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = $("#callTarget");
      if (input) input.value += button.dataset.digit;
    });
  });

  const audioCall = $("#audioCall");

  if (audioCall) {
    audioCall.addEventListener("click", () => {
      prepareLocalCall("audio");
    });
  }

  const videoCall = $("#videoCall");

  if (videoCall) {
    videoCall.addEventListener("click", () => {
      prepareLocalCall("video");
    });
  }

  const endCall = $("#endCall");

  if (endCall) {
    endCall.addEventListener("click", stopLocalCall);
  }

  const answerButton = $("#answerCall");

  if (answerButton) {
    answerButton.addEventListener("click", answerCall);
  }

  const favoriteButton = $("#addFavorite");

  if (favoriteButton) {
    favoriteButton.addEventListener("click", addFavorite);
  }

  const contactButton = $("#saveContact");

  if (contactButton) {
    contactButton.addEventListener("click", saveContact);
  }

  /* Chargement initial des listes locales */
  renderFavorites();
  renderContacts();
}

/* =====================================================
   DÉMARRAGE DE LA PLATEFORME
===================================================== */

async function startMaisonUniversAI() {
  loadCreatorBio();
  connectInterfaceEvents();

  if (!initializeSupabase()) {
    return;
  }

  await restoreSession();
  watchAuthChanges();

  console.log("LA MAISON UNIVERS AI est initialisée.");
}

if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    startMaisonUniversAI
  );
} else {
  startMaisonUniversAI();
}

/* =====================================================
   FIN DU FICHIER SCRIPT.JS
===================================================== */
