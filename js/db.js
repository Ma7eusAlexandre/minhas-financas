// Banco de dados local (IndexedDB): tudo fica guardado no próprio aparelho.
'use strict';

const DB_NOME = 'minhas-financas';
const DB_VERSAO = 3; // 2: 'acertos' (pagamentos de quem te deve) · 3: 'combinados' (dívidas em parcelas)
const LOJAS = ['lancamentos', 'categorias', 'cartoes', 'pessoas', 'contasFixas', 'metas', 'favoritos', 'fotos', 'acertos', 'combinados'];
let _db = null;

function abrirDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NOME, DB_VERSAO);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const loja of LOJAS) {
        if (!db.objectStoreNames.contains(loja)) db.createObjectStore(loja, { keyPath: 'id' });
      }
    };
    r.onsuccess = () => {
      _db = r.result;
      _db.onversionchange = () => { _db.close(); location.reload(); }; // outra aba abriu uma versão nova do app
      resolve(_db);
    };
    r.onerror = () => reject(r.error);
  });
}

function _pedido(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
function _loja(nome, modo) { return _db.transaction(nome, modo).objectStore(nome); }

const DB = {
  todos: (loja) => _pedido(_loja(loja, 'readonly').getAll()),
  pegar: (loja, id) => _pedido(_loja(loja, 'readonly').get(id)),
  salvar: (loja, obj) => _pedido(_loja(loja, 'readwrite').put(obj)),
  apagar: (loja, id) => _pedido(_loja(loja, 'readwrite').delete(id)),
  limpar: (loja) => _pedido(_loja(loja, 'readwrite').clear()),
};

function novoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
