// Sincronização entre celular, tablet e PC usando Firebase (plano grátis).
// Como funciona: cada aparelho continua guardando tudo localmente (funciona sem internet).
// Quando você entra com o Google, cada mudança é enviada para a nuvem e os outros
// aparelhos recebem em poucos segundos. Se dois aparelhos mudarem a mesma coisa,
// vale a mudança mais recente.
'use strict';

const FB_VERSAO = '12.6.0';
const LOJAS_SYNC = ['categorias', 'pessoas', 'cartoes', 'contasFixas', 'metas', 'favoritos', 'lancamentos', 'fotos', 'acertos', 'combinados'];
const SYNC = { fb: null, usuario: null, estado: 'desligado', erro: '', remoto: {}, prontos: new Set(), ultima: 0, carregando: false };
let _ouvintes = [];
let _renderTempo = null;

function syncConfigurado() { return !!window.FIREBASE_CONFIG; }
function syncLogado() { return !!SYNC.usuario; }

async function iniciarSync() {
  if (!syncConfigurado()) { SYNC.estado = 'sem-config'; return; }
  SYNC.carregando = true;
  try {
    const base = `https://www.gstatic.com/firebasejs/${FB_VERSAO}/`;
    const [appM, authM, fsM] = await Promise.all([
      import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js'),
    ]);
    const app = appM.initializeApp(window.FIREBASE_CONFIG);
    const auth = authM.getAuth(app);
    let db;
    try {
      db = fsM.initializeFirestore(app, { localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() }) });
    } catch (e) { db = fsM.getFirestore(app); }
    SYNC.fb = { authM, fsM, auth, db };
    authM.getRedirectResult(auth).catch(() => { /* sem login pendente */ });
    authM.onAuthStateChanged(auth, (u) => {
      SYNC.usuario = u;
      SYNC.carregando = false;
      if (u) ligarOuvintes(); else { desligarOuvintes(); SYNC.estado = 'desligado'; }
      agendarRender();
    });
  } catch (e) {
    console.warn('Sincronização indisponível:', e);
    SYNC.carregando = false;
    SYNC.estado = 'sem-sdk';
    agendarRender();
  }
}

async function entrarGoogle() {
  if (!SYNC.fb) { aviso(navigator.onLine ? 'Aguarde, carregando…' : 'Sem internet agora.'); return; }
  const { authM, auth } = SYNC.fb;
  const provedor = new authM.GoogleAuthProvider();
  provedor.setCustomParameters({ prompt: 'select_account' });
  try {
    await authM.signInWithPopup(auth, provedor);
    aviso('Conectado ✓ Sincronizando…');
  } catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
      await authM.signInWithRedirect(auth, provedor);
    } else if (e.code !== 'auth/popup-closed-by-user') {
      aviso('Não consegui entrar: ' + (e.code || e.message));
    }
  }
}
async function sairGoogle() {
  if (!SYNC.fb) return;
  await SYNC.fb.authM.signOut(SYNC.fb.auth);
  aviso('Desconectado. Os dados continuam neste aparelho.');
}

function desligarOuvintes() { _ouvintes.forEach(f => f()); _ouvintes = []; }
function ligarOuvintes() {
  desligarOuvintes();
  SYNC.estado = 'sincronizando';
  SYNC.prontos.clear();
  const { fsM, db } = SYNC.fb;
  const uid = SYNC.usuario.uid;
  for (const loja of LOJAS_SYNC) {
    SYNC.remoto[loja] = new Map();
    const ref = fsM.collection(db, 'usuarios', uid, loja);
    _ouvintes.push(fsM.onSnapshot(ref, (snap) => { filaReceber = filaReceber.then(() => aoReceber(loja, snap)).catch(console.error); },
      (err) => { SYNC.estado = 'erro'; SYNC.erro = err.code || err.message; agendarRender(); }));
  }
}
let filaReceber = Promise.resolve();

async function aoReceber(loja, snap) {
  let mudou = false;
  for (const ch of snap.docChanges()) {
    const r = ch.doc.data();
    if (ch.type === 'removed') { SYNC.remoto[loja].delete(ch.doc.id); continue; }
    const tRemoto = r.atualizadoEm || 0;
    SYNC.remoto[loja].set(ch.doc.id, tRemoto);
    if (ch.doc.metadata.hasPendingWrites) continue; // é uma mudança feita aqui mesmo
    const local = loja === 'fotos' ? await DB.pegar('fotos', ch.doc.id) : S[loja].find(x => x.id === ch.doc.id);
    if (tRemoto <= (local?.atualizadoEm || 0)) continue;
    if (r.apagado) {
      if (local) { await apagarLocal(loja, ch.doc.id); mudou = true; }
      continue;
    }
    if (loja === 'fotos') {
      try {
        const blob = await (await fetch(r.dados)).blob();
        await DB.salvar('fotos', { id: r.id, blob, atualizadoEm: tRemoto });
      } catch (e) { /* foto com problema: ignora */ }
    } else {
      await DB.salvar(loja, r);
      atualizarMemoria(loja, r);
      mudou = true;
    }
  }
  if (!SYNC.prontos.has(loja)) {
    SYNC.prontos.add(loja);
    await enviarPendentes(loja);
    if (SYNC.prontos.size === LOJAS_SYNC.length) {
      await removerPadraoDuplicado();
      SYNC.estado = 'ok';
      mudou = true;
    }
  }
  if (SYNC.estado === 'ok') {
    SYNC.ultima = Date.now();
    if (mudou && (loja === 'pessoas' || loja === 'lancamentos')) await removerPadraoDuplicado();
  }
  if (mudou) agendarRender();
}

// Envia o que este aparelho tem e a nuvem não tem (ou tem mais antigo)
async function enviarPendentes(loja) {
  const itens = loja === 'fotos' ? await DB.todos('fotos') : S[loja].slice();
  for (const o of itens) {
    const tR = SYNC.remoto[loja].get(o.id);
    if (tR === undefined || (o.atualizadoEm || 0) > tR) await syncEnviar(loja, o);
  }
}

async function syncEnviar(loja, obj) {
  if (!syncLogado() || !SYNC.fb) return;
  const { fsM, db } = SYNC.fb;
  const ref = fsM.doc(db, 'usuarios', SYNC.usuario.uid, loja, obj.id);
  let dados;
  if (loja === 'fotos') {
    try { dados = { id: obj.id, dados: await fotoParaNuvem(obj.blob), atualizadoEm: obj.atualizadoEm || Date.now() }; } catch (e) { return; }
  } else {
    dados = JSON.parse(JSON.stringify(obj)); // tira campos vazios (o Firestore não aceita "undefined")
  }
  SYNC.remoto[loja]?.set(obj.id, dados.atualizadoEm || 0);
  fsM.setDoc(ref, dados).catch((e) => { SYNC.estado = 'erro'; SYNC.erro = e.code || e.message; agendarRender(); });
}
function syncApagar(loja, id) {
  if (!syncLogado() || !SYNC.fb) return;
  const { fsM, db } = SYNC.fb;
  const marca = { id, apagado: true, atualizadoEm: Date.now() };
  SYNC.remoto[loja]?.set(id, marca.atualizadoEm);
  fsM.setDoc(fsM.doc(db, 'usuarios', SYNC.usuario.uid, loja, id), marca).catch(() => { /* tenta de novo depois */ });
}

// Depois de restaurar um backup: a nuvem passa a ser igual a este aparelho
async function syncSubstituirTudo() {
  if (!syncLogado() || !SYNC.prontos.size) return;
  for (const loja of LOJAS_SYNC) {
    const locais = loja === 'fotos' ? await DB.todos('fotos') : S[loja];
    const ids = new Set(locais.map(o => o.id));
    for (const id of SYNC.remoto[loja].keys()) if (!ids.has(id)) syncApagar(loja, id);
    for (const o of locais) {
      o.atualizadoEm = Date.now();
      if (loja === 'fotos') await DB.salvar('fotos', o);
      await syncEnviar(loja, o);
    }
  }
}

// Foto menor para a nuvem (o plano grátis guarda até ~1 MB por item)
async function fotoParaNuvem(blob) {
  const img = await createImageBitmap(blob);
  let max = 900, q = 0.6, texto;
  do {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    texto = c.toDataURL('image/jpeg', q);
    max = Math.round(max * 0.75); q = Math.max(0.4, q - 0.1);
  } while (texto.length > 700000 && max > 200);
  return texto;
}

// Ao juntar aparelhos: cada um pode ter criado sua própria pessoa padrão ("Mateus").
// Se houver duas pessoas com o mesmo nome, junta numa só (os lançamentos passam para ela).
let _juntando = false;
async function removerPadraoDuplicado() {
  if (_juntando) return;
  _juntando = true;
  try {
    const porNome = {};
    for (const p of S.pessoas.slice().sort((a, b) => (a.id === 'eu') - (b.id === 'eu') || a.id.localeCompare(b.id))) {
      const chave = semAcento(p.nome).trim();
      if (!porNome[chave]) { porNome[chave] = p; continue; }
      const fica = porNome[chave];
      for (const l of S.lancamentos.filter(x => x.pessoaId === p.id)) await guardar('lancamentos', { ...l, pessoaId: fica.id });
      await remover('pessoas', p.id);
      if (CFG.pessoaPadrao === p.id) { CFG.pessoaPadrao = fica.id; salvarCFG(); }
    }
  } finally { _juntando = false; }
}

function agendarRender() {
  clearTimeout(_renderTempo);
  _renderTempo = setTimeout(() => {
    // não atrapalha quem está digitando na busca
    if (document.activeElement && document.activeElement.id === 'ex-busca') return;
    render();
  }, 300);
}

function textoStatusSync() {
  if (!syncConfigurado()) return ['Não configurada', 'apagado', '⚪'];
  if (SYNC.carregando) return ['Carregando…', 'apagado', '⏳'];
  if (SYNC.estado === 'sem-sdk') return ['Sem internet — usando só este aparelho', 'amarelo', '📴'];
  if (!syncLogado()) return ['Desligada — entre com Google', 'amarelo', '☁️'];
  if (!navigator.onLine) return ['Sem internet — envia quando voltar', 'amarelo', '📴'];
  if (SYNC.estado === 'erro') return ['Erro: ' + SYNC.erro, 'vermelho', '⚠️'];
  if (SYNC.estado === 'sincronizando') return ['Sincronizando…', 'azul', '🔄'];
  return ['Sincronizado', 'verde', '✅'];
}
window.addEventListener('online', agendarRender);
window.addEventListener('offline', agendarRender);
