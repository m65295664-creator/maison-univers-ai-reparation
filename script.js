
/* =====================================================
   LA MAISON UNIVERS AI
   SCRIPT PRINCIPAL — PARTIE 1/4
   Configuration, Supabase et Assistant IA
===================================================== */

// 1. CONFIGURATION SUPABASE
const SUPABASE_URL =
  "https://cewbsshgyaafoqmywbfd.supabase.co";

const SUPABASE_ANON_KEY =
  "sb_publishable_0C2634cGa6sr-jhaMNxqng_1-d09c3M";

// 2. CONFIGURATION DE L'APPLICATION
const MODE_TEST = true;

const APP_NAME = "LA MAISON UNIVERS AI";

const SYSTEM_PROMPT = `
Tu es l'assistant officiel de LA MAISON UNIVERS AI.

Ton rôle :
- Répondre clairement et intelligemment.
- Utiliser un français simple et naturel.
- Aider les étudiants et les utilisateurs.
- Expliquer les sciences, les technologies et l'informatique.
- Aider à écrire, calculer, apprendre et créer.
- Ne jamais inventer des informations ou des sources.
- Reconnaître honnêtement tes limites.
- Répondre dans la langue utilisée par l'utilisateur.

Tu dois être utile, respectueux, précis et pédagogique.
`;

// 3. IDENTITÉ DU FONDATEUR
const CREATOR_FALLBACK = {
  name: "Mathias Diarra",
  city: "Bamako",
  country: "Mali",
  project: "LA MAISON UNIVERS AI",
  year: 2026
};

const CREATOR_STATEMENT =
  "LA MAISON UNIVERS AI a été créée par Mathias Diarra à Bamako, au Mali, en 2026.";

// 4. ADRESSE DE LA FONCTION IA SÉCURISÉE
const AI_FUNCTION_URL =
  SUPABASE_URL + "/functions/v1/smooth-action";

// 5. VARIABLES GLOBALES
let supabaseClient = null;
let currentUser = null;
let currentProfile = null;
let chatHistory = [];
let currentCall = null;
let localStream = null;
let peerConnection = null;

// 6. OUTILS GÉNÉRAUX
function getElement(id) {
  return document.getElementById(id);
}

function showMessage(message) {
  console.log("[MAISON UNIVERS AI]", message);

  const status = getElement("status");

  if (status) {
    status.textContent = message;
  }
}

function safeText(value) {
  return String(value ?? "").trim();
}

// 7. INITIALISATION SUPABASE
function initializeSupabase() {
  if (!window.supabase) {
    showMessage("Erreur : bibliothèque Supabase absente.");
    return false;
  }

  try {
    supabaseClient = window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_ANON_KEY
    );

    showMessage("Connexion à Supabase initialisée.");
    return true;

  } catch (error) {
    console.error("Erreur Supabase :", error);
    showMessage("Impossible d'initialiser Supabase.");
    return false;
  }
}

// 8. APPEL DE L'ASSISTANT IA
async function askMaisonAI(question) {
  const prompt = safeText(question);

  if (!prompt) {
    return "Écris d'abord ta question.";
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

    const data = await response.json();

    if (!response.ok) {
      console.error("Erreur fonction IA :", data);
      return "Le service IA rencontre un problème. Réessaie plus tard.";
    }

    const answer =
      data.answer ||
      data.response ||
      data.text ||
      data.message;

    if (typeof answer !== "string" || !answer.trim()) {
      console.error("Réponse IA inattendue :", data);
      return "Le service IA n'a pas fourni de réponse valide.";
    }

    chatHistory.push({
      role: "user",
      content: prompt
    });

    chatHistory.push({
      role: "assistant",
      content: answer
    });

    if (chatHistory.length > 20) {
      chatHistory = chatHistory.slice(-20);
    }

    return answer;

  } catch (error) {
    console.error("Erreur assistant IA :", error);
    return "Connexion impossible au service IA. Vérifie Internet et réessaie.";
  }
}

// 9. FONCTION DE TEST DE L'ASSISTANT
async function testMaisonAI() {
  showMessage("Test de l'assistant IA en cours...");

  const answer = await askMaisonAI(
    "Bonjour, présente-toi brièvement."
  );

  console.log("Résultat du test IA :", answer);
  showMessage(answer);

  return answer;
}

// =====================================================
// LA MAISON UNIVERS AI — PARTIE 2/4
// INSCRIPTION, CONNEXION ET COMMUNAUTÉ
// =====================================================

// 10. INSCRIPTION
async function signUp(email, password, profile = {}) {
  if (!supabaseClient) {
    return { success: false, message: "Supabase n'est pas initialisé." };
  }

  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email: safeText(email),
      password: password,
      options: {
        data: {
          first_name: safeText(profile.first_name),
          last_name: safeText(profile.last_name),
          country: safeText(profile.country),
          phone: safeText(profile.phone),
          age: profile.age || null,
          address: safeText(profile.address)
        }
      }
    });

    if (error) throw error;

    currentUser = data.user || null;

    return {
      success: true,
      message: data.session
        ? "Compte créé avec succès."
        : "Compte créé. Vérifie ton adresse e-mail.",
      user: data.user
    };

  } catch (error) {
    console.error("Inscription :", error);
    return { success: false, message: error.message };
  }
}

// 11. CONNEXION
async function signIn(email, password) {
  try {
    const { data, error } =
      await supabaseClient.auth.signInWithPassword({
        email: safeText(email),
        password
      });

    if (error) throw error;

    currentUser = data.user;

    return { success: true, user: data.user };

  } catch (error) {
    console.error("Connexion :", error);
    return { success: false, message: error.message };
  }
}

// 12. DÉCONNEXION
async function signOut() {
  if (!supabaseClient) return;

  const { error } = await supabaseClient.auth.signOut();

  if (error) {
    console.error(error);
    return;
  }

  currentUser = null;
  currentProfile = null;
  showMessage("Déconnexion réussie.");
}

// 13. RESTAURER LA SESSION
async function restoreSession() {
  if (!supabaseClient) return null;

  const { data, error } =
    await supabaseClient.auth.getSession();

  if (error) {
    console.error(error);
    return null;
  }

  currentUser = data.session?.user || null;
  return currentUser;
}

// 14. CHARGER LES PUBLICATIONS
async function loadPosts() {
  if (!supabaseClient) return [];

  try {
    const { data, error } = await supabaseClient
      .from("posts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) throw error;

    return data || [];

  } catch (error) {
    console.error("Chargement publications :", error);
    return [];
  }
}

// 15. PUBLIER UN MESSAGE
async function createPost(content) {
  if (!currentUser) {
    return { success: false, message: "Connecte-toi d'abord." };
  }

  const text = safeText(content);

  if (!text) {
    return { success: false, message: "Publication vide." };
  }

  try {
    const { data, error } = await supabaseClient
      .from("posts")
      .insert({
        user_id: currentUser.id,
        content: text
      })
      .select()
      .single();

    if (error) throw error;

    return { success: true, post: data };

  } catch (error) {
    console.error("Publication :", error);
    return { success: false, message: error.message };
  }
}

// 16. SUPPRIMER UNE PUBLICATION
async function deletePost(postId) {
  if (!currentUser) return false;

  try {
    const { error } = await supabaseClient
      .from("posts")
      .delete()
      .eq("id", postId)
      .eq("user_id", currentUser.id);

    if (error) throw error;

    return true;

  } catch (error) {
    console.error(error);
    return false;
  }
}

// FIN PARTIE 2/4

// =====================================================
// LA MAISON UNIVERS AI — PARTIE 3/4
// MESSAGERIE, FAVORIS ET APPELS
// =====================================================

// 17. ENVOYER UN MESSAGE
async function sendMessage(recipientId, content) {
  if (!currentUser) {
    return { success: false, message: "Connecte-toi d'abord." };
  }

  const text = safeText(content);

  if (!recipientId || !text) {
    return { success: false, message: "Message incomplet." };
  }

  try {
    const { data, error } = await supabaseClient
      .from("messages")
      .insert({
        sender_id: currentUser.id,
        recipient_id: recipientId,
        content: text
      })
      .select()
      .single();

    if (error) throw error;

    return { success: true, message: data };

  } catch (error) {
    console.error("Envoi message :", error);
    return { success: false, message: error.message };
  }
}

// 18. CHARGER LES MESSAGES
async function loadMessages(otherUserId) {
  if (!currentUser || !otherUserId) return [];

  try {
    const { data, error } = await supabaseClient
      .from("messages")
      .select("*")
      .or(
        `and(sender_id.eq.${currentUser.id},recipient_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},recipient_id.eq.${currentUser.id})`
      )
      .order("created_at", { ascending: true });

    if (error) throw error;

    return data || [];

  } catch (error) {
    console.error("Chargement messages :", error);
    return [];
  }
}

// 19. AJOUTER UN FAVORI
async function addFavorite(itemId) {
  if (!currentUser) return false;

  try {
    const { error } = await supabaseClient
      .from("likes")
      .insert({
        user_id: currentUser.id,
        post_id: itemId
      });

    if (error) throw error;

    return true;

  } catch (error) {
    console.error("Favori :", error);
    return false;
  }
}

// 20. CONFIGURATION WEBRTC
const RTC_CONFIGURATION = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" }
  ]
};

// 21. PRÉPARER UN APPEL AUDIO OU VIDÉO
async function prepareCall(video = false) {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: video
    });

    peerConnection = new RTCPeerConnection(
      RTC_CONFIGURATION
    );

    localStream.getTracks().forEach(track => {
      peerConnection.addTrack(track, localStream);
    });

    return {
      success: true,
      stream: localStream,
      connection: peerConnection
    };

  } catch (error) {
    console.error("Préparation appel :", error);

    return {
      success: false,
      message: error.message
    };
  }
}

// 22. TERMINER UN APPEL
function endCall() {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }

  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }

  currentCall = null;
  showMessage("Appel terminé.");
}

// FIN PARTIE 3/4

// =====================================================
// LA MAISON UNIVERS AI — PARTIE 4/4
// ÉVÉNEMENTS ET DÉMARRAGE
// =====================================================

// 23. ENVOYER UNE QUESTION DEPUIS L'INTERFACE
async function handleChatSubmit() {
  const input =
    getElement("chatInput") ||
    getElement("userInput");

  const output =
    getElement("chatResponse") ||
    getElement("chatMessages");

  if (!input || !output) {
    showMessage("Zone de discussion introuvable.");
    return;
  }

  const question = safeText(input.value);

  if (!question) return;

  input.value = "";
  output.textContent = "L'assistant réfléchit...";

  const answer = await askMaisonAI(question);

  output.textContent = answer;
}

// 24. TESTER SUPABASE
async function testSupabase() {
  if (!supabaseClient) {
    return false;
  }

  try {
    const { error } = await supabaseClient
      .from("fondateur_maison_univers")
      .select("*")
      .limit(1);

    if (error) throw error;

    showMessage("Connexion Supabase réussie.");
    return true;

  } catch (error) {
    console.error("Test Supabase :", error);
    showMessage("Supabase répond, mais la vérification a échoué.");
    return false;
  }
}

// 25. CONNECTER LES BOUTONS
function connectInterfaceEvents() {
  const chatButton =
    getElement("sendButton") ||
    getElement("sendMessageButton");

  if (chatButton) {
    chatButton.addEventListener(
      "click",
      handleChatSubmit
    );
  }

  const logoutButton = getElement("logoutButton");

  if (logoutButton) {
    logoutButton.addEventListener("click", signOut);
  }

  const testButton = getElement("testAIButton");

  if (testButton) {
    testButton.addEventListener("click", testMaisonAI);
  }
}

// 26. DÉMARRAGE PRINCIPAL
async function startMaisonUniversAI() {
  showMessage("Initialisation de LA MAISON UNIVERS AI...");

  const initialized = initializeSupabase();

  if (!initialized) return;

  await restoreSession();

  connectInterfaceEvents();

  showMessage(
    currentUser
      ? "Bienvenue dans LA MAISON UNIVERS AI."
      : "Plateforme initialisée. Connecte-toi ou crée un compte."
  );
}

// 27. LANCEMENT AUTOMATIQUE
if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    startMaisonUniversAI
  );
} else {
  startMaisonUniversAI();
}

// =====================================================
// FIN DU SCRIPT PRINCIPAL
// LA MAISON UNIVERS AI
// =====================================================
