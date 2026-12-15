(() => {
  "use strict";

  const UNIVERS = [
    {id:"memoire", icon:"🧠", name:"Univers Mémoire", tagline:"Préserver les connaissances", desc:"Organiser, retrouver et transmettre les connaissances, les histoires, les idées et les souvenirs utiles.", ideas:["Carnet de connaissances","Archives personnelles","Transmission des savoirs"]},
    {id:"vie", icon:"🌐", name:"Ma Vie Numérique", tagline:"Un espace personnel organisé", desc:"Rassembler ses projets, ses notes, ses objectifs et ses activités numériques dans un espace personnel.", ideas:["Tableau de bord personnel","Objectifs et tâches","Portfolio numérique"]},
    {id:"langue", icon:"🗣️", name:"Langue Universelle", tagline:"Mieux communiquer", desc:"Faciliter la compréhension entre les langues et les cultures grâce à l’explication, la traduction et l’apprentissage.", ideas:["Traduction et reformulation","Apprentissage des langues","Expressions culturelles"]},
    {id:"invention", icon:"💡", name:"Invention Mondiale", tagline:"Transformer les idées en projets", desc:"Développer des idées, imaginer des solutions et structurer des projets utiles à la société.", ideas:["Générateur de concepts","Plan de projet","Prototype et expérimentation"]},
    {id:"ecole", icon:"🎓", name:"École Sans Frontières", tagline:"Apprendre sans frontières", desc:"Aider les apprenants à comprendre les matières, réviser, pratiquer et progresser à leur rythme.", ideas:["Explications simples","Exercices corrigés","Plans de révision"]},
    {id:"humanite", icon:"🤝", name:"Humanité Connectée", tagline:"Créer des liens positifs", desc:"Encourager l’entraide, les échanges de compétences et les collaborations entre personnes.", ideas:["Projets collaboratifs","Partage de compétences","Initiatives solidaires"]},
    {id:"planete", icon:"🌍", name:"Planète Sentinelle", tagline:"Protéger notre environnement", desc:"Sensibiliser aux enjeux environnementaux et aider à imaginer des actions locales et responsables.", ideas:["Éco-gestes","Observation environnementale","Projets communautaires"]},
    {id:"idee", icon:"🎨", name:"Idée en Réalité", tagline:"Créer et concrétiser", desc:"Accompagner la création de textes, contenus, présentations, prototypes et supports de communication.", ideas:["Atelier de rédaction","Concepts visuels","Plan de réalisation"]},
    {id:"talents", icon:"⭐", name:"Talents Invisibles", tagline:"Révéler les capacités", desc:"Mettre en valeur les talents, les réalisations et les compétences parfois peu visibles.", ideas:["Profil de compétences","Portfolio","Parcours de progression"]},
    {id:"science", icon:"🔬", name:"Science Vivante", tagline:"Explorer et comprendre", desc:"Rendre les sciences accessibles par des explications, des expériences prudentes et des démarches de recherche.", ideas:["Vulgarisation scientifique","Méthode expérimentale","Questions et découvertes"]}
  ];

  const $ = (id) => document.getElementById(id);
  let client = null, currentUser = null, toastTimer = null;
  const history = [];

  function toast(message) {
    const el = $("toast"); if (!el) return;
    el.textContent = message; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
  }
  function showPage(id) {
    document.querySelectorAll(".page").forEach(p => p.classList.toggle("active", p.id === id));
    document.querySelectorAll("[data-page]").forEach(b => b.classList.toggle("active", b.dataset.page === id));
    $("drawer")?.classList.remove("open"); $("shade")?.classList.remove("show");
    window.scrollTo({top:0, behavior:"smooth"});
  }
  function escapeHTML(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }
  function renderUnivers() {
    const card = u => `<article class="universe-card" data-universe="${u.id}">
      <div class="universe-icon">${u.icon}</div><h3>${u.name}</h3><p class="muted">${u.tagline}</p>
      <button class="text-link" data-open-universe="${u.id}">Découvrir →</button></article>`;
    $("universeGrid").innerHTML = UNIVERS.map(card).join("");
    $("homeUnivers").innerHTML = UNIVERS.slice(0,4).map(card).join("");
  }
  function openUniverse(id) {
    const u = UNIVERS.find(x => x.id === id); if (!u) return;
    $("universeDetail").innerHTML = `<p class="eyebrow">${u.icon} UNIVERS</p><h2>${u.name}</h2><p>${u.desc}</p>
      <h3>Ce que tu peux y faire</h3><ul>${u.ideas.map(x=>`<li>${escapeHTML(x)}</li>`).join("")}</ul>
      <button class="primary" data-ask-universe="${u.id}">Demander de l’aide à l’IA</button>`;
    $("universeDetail").classList.remove("hidden");
    $("universeDetail").scrollIntoView({behavior:"smooth",block:"start"});
  }
  function addChat(role, text) {
    const log = $("chatLog"); const div = document.createElement("div");
    div.className = `bubble ${role}`; div.textContent = text;
    log.appendChild(div); log.scrollTop = log.scrollHeight;
  }
  async function askAI(question) {
    const cfg = window.MAISON_CONFIG || {};
    if (!cfg.AI_FUNCTION_URL || !cfg.SUPABASE_PUBLISHABLE_KEY || cfg.SUPABASE_PUBLISHABLE_KEY.startsWith("REMPLACE")) {
      addChat("assistant", "Le service IA n’est pas encore configuré. Vérifie la clé publishable dans config.js.");
      return;
    }
    addChat("assistant", "Je réfléchis…");
    const pending = $("chatLog").lastElementChild;
    try {
      const response = await fetch(cfg.AI_FUNCTION_URL, {
        method:"POST",
        headers:{"Content-Type":"application/json","apikey":cfg.SUPABASE_PUBLISHABLE_KEY,"Authorization":`Bearer ${cfg.SUPABASE_PUBLISHABLE_KEY}`},
        body:JSON.stringify({question, message:question, systemPrompt:"Tu es l’assistant officiel de LA MAISON UNIVERS AI, créée par Mathias Diarra à Bamako, Mali, en 2026. Réponds en français simple, clairement et sans inventer de sources.", history:history.slice(-12)})
      });
      const raw = await response.text();
      let data; try { data = JSON.parse(raw); } catch { data = {answer:raw}; }
      if (!response.ok) throw new Error(data.error || data.message || `Erreur HTTP ${response.status}`);
      const answer = data.answer || data.response || data.reply || data.result || data.output || data.text || (data.data && (data.data.answer || data.data.response)) || "Le service a répondu, mais aucun texte de réponse reconnu n’a été trouvé.";
      pending.textContent = typeof answer === "string" ? answer : JSON.stringify(answer);
      history.push({role:"user",content:question},{role:"assistant",content:pending.textContent});
    } catch (e) {
      pending.textContent = `Impossible de contacter le service IA : ${e.message}`;
    }
  }
  async function initSupabase() {
    const cfg = window.MAISON_CONFIG || {};
    if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY || cfg.SUPABASE_PUBLISHABLE_KEY.startsWith("REMPLACE")) {
      $("accountNotice").textContent = "Supabase n’est pas configuré. Ajoute la clé sb_publishable dans config.js.";
      return;
    }
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
    try {
      const {data:{session}} = await client.auth.getSession();
      updateAuth(session?.user || null);
      client.auth.onAuthStateChange((_event, session) => updateAuth(session?.user || null));
      await loadPosts();
    } catch (e) { $("accountNotice").textContent = `Connexion Supabase : ${e.message}`; }
  }
  function updateAuth(user) {
    currentUser = user;
    $("authStatus").textContent = user ? "Connecté" : "Mode visiteur";
    $("userEmail").textContent = user ? `Connecté : ${user.email}` : "";
    $("logoutBtn").classList.toggle("hidden", !user);
    $("accountNotice").textContent = user ? "Ton compte est connecté." : "Connecte-toi ou crée un compte.";
  }
  async function signIn(signup=false) {
    if (!client) return toast("Configure d’abord Supabase dans config.js.");
    const email = $("email").value.trim(), password = $("password").value;
    try {
      const result = signup
        ? await client.auth.signUp({email,password})
        : await client.auth.signInWithPassword({email,password});
      if (result.error) throw result.error;
      $("accountNotice").textContent = signup ? "Inscription envoyée. Vérifie ton e-mail si la confirmation est activée." : "Connexion réussie.";
      toast(signup ? "Inscription envoyée" : "Connexion réussie");
    } catch(e) { $("accountNotice").textContent = e.message; }
  }
  async function loadPosts() {
    if (!client) return;
    const {data,error} = await client.from("posts").select("*").order("created_at",{ascending:false}).limit(30);
    if (error) { $("communityNotice").textContent = `Chargement indisponible : ${error.message}`; return; }
    $("posts").innerHTML = (data || []).map(p => `<article class="post"><p>${escapeHTML(p.content)}</p><small>${p.created_at ? new Date(p.created_at).toLocaleString("fr-FR") : ""}</small></article>`).join("") || '<p class="muted">Aucune publication pour le moment.</p>';
  }
  async function publishPost(e) {
    e.preventDefault();
    if (!client || !currentUser) return toast("Connecte-toi pour publier.");
    const content = $("postText").value.trim(); if (!content) return;
    const {error} = await client.from("posts").insert({user_id:currentUser.id,content});
    if (error) return toast(`Publication impossible : ${error.message}`);
    $("postText").value = ""; toast("Publication envoyée."); await loadPosts();
  }

  document.addEventListener("click", e => {
    const page = e.target.closest("[data-page]"); if (page) return showPage(page.dataset.page);
    const open = e.target.closest("[data-open-universe]"); if (open) return openUniverse(open.dataset.openUniverse);
    const ask = e.target.closest("[data-ask-universe]");
    if (ask) {
      const u = UNIVERS.find(x=>x.id===ask.dataset.askUniverse);
      showPage("assistant"); $("chatInput").value = `Aide-moi à développer le projet « ${u.name} » : ${u.desc}`;
      $("chatInput").focus();
    }
  });
  $("menuBtn").addEventListener("click", () => {$("drawer").classList.add("open");$("shade").classList.add("show");});
  $("shade").addEventListener("click", () => {$("drawer").classList.remove("open");$("shade").classList.remove("show");});
  $("chatForm").addEventListener("submit", async e => {
    e.preventDefault(); const q=$("chatInput").value.trim(); if(!q)return;
    $("chatInput").value=""; addChat("user",q); await askAI(q);
  });
  $("authForm").addEventListener("submit", e => {e.preventDefault();signIn(false);});
  $("signupBtn").addEventListener("click", () => signIn(true));
  $("logoutBtn").addEventListener("click", async () => {if(client){const {error}=await client.auth.signOut();if(error)toast(error.message);else toast("Déconnexion effectuée.");}});
  $("postForm").addEventListener("submit", publishPost);
  renderUnivers(); initSupabase();
})();
