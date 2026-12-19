// Minhas Finanças — app pessoal. Tudo fica salvo no aparelho (IndexedDB).
'use strict';

/* =========================================================
   1. ESTADO E CONFIGURAÇÕES
   ========================================================= */
const S = { lancamentos: [], categorias: [], cartoes: [], pessoas: [], contasFixas: [], metas: [], favoritos: [], acertos: [], combinados: [] };
const CFG_CHAVE = 'minhas-financas-config';
let CFG = {};
try { CFG = JSON.parse(localStorage.getItem(CFG_CHAVE) || '{}'); } catch (e) { CFG = {}; }
function salvarCFG() { localStorage.setItem(CFG_CHAVE, JSON.stringify(CFG)); }

// Salva no aparelho e envia para a nuvem (se a sincronização estiver ligada)
async function guardar(loja, obj, padrao) {
  obj.atualizadoEm = padrao ? 1 : Date.now(); // itens padrão ficam "antigos" para nunca sobrescrever os da nuvem
  await DB.salvar(loja, obj);
  atualizarMemoria(loja, obj);
  syncEnviar(loja, obj);
}
async function remover(loja, id) {
  await apagarLocal(loja, id);
  syncApagar(loja, id);
}
// Só no aparelho (usado também quando chega mudança da nuvem)
function atualizarMemoria(loja, obj) {
  const lista = S[loja];
  const i = lista.findIndex(x => x.id === obj.id);
  if (i >= 0) lista[i] = obj; else lista.push(obj);
  if (loja === 'categorias') lista.sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999));
}
async function apagarLocal(loja, id) {
  await DB.apagar(loja, id);
  if (S[loja]) S[loja] = S[loja].filter(x => x.id !== id);
}
async function salvarFoto(id, blob) {
  const f = { id, blob, atualizadoEm: Date.now() };
  await DB.salvar('fotos', f);
  syncEnviar('fotos', f);
}

/* =========================================================
   2. FERRAMENTAS (datas, dinheiro, texto)
   ========================================================= */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const din = (v) => BRL.format(Math.round((v || 0) * 100) / 100);
const soma = (lista, fn) => Math.round(lista.reduce((t, x) => t + (fn ? fn(x) : x), 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function lerValor(t) {
  t = String(t ?? '').trim().replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); // "2.800" = dois mil e oitocentos
  const n = parseFloat(t);
  return isNaN(n) ? NaN : Math.round(n * 100) / 100;
}
function valorCampo(v) { return v ? String(v.toFixed(2)).replace('.', ',') : ''; }

function isoDe(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function hoje() { return isoDe(new Date()); }
function mesDe(iso) { return iso.slice(0, 7); }
function partes(iso) { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; }
function diasNoMes(y, m) { return new Date(y, m, 0).getDate(); }
function somaMeses(iso, n) {
  const { y, m, d } = partes(iso);
  const alvo = new Date(y, m - 1 + n, 1);
  const dia = Math.min(d, diasNoMes(alvo.getFullYear(), alvo.getMonth() + 1));
  return isoDe(new Date(alvo.getFullYear(), alvo.getMonth(), dia));
}
function somaMesYM(ym, n) { return mesDe(somaMeses(ym + '-01', n)); }
function diasEntre(isoA, isoB) {
  const a = partes(isoA), b = partes(isoB);
  return Math.round((new Date(b.y, b.m - 1, b.d) - new Date(a.y, a.m - 1, a.d)) / 86400000);
}
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
function nomeMes(ym, longo) {
  const [y, m] = ym.split('-').map(Number);
  return longo ? MESES_LONGOS[m - 1] + ' de ' + y : MESES[m - 1] + '/' + String(y).slice(2);
}
function dataCurta(iso) { const { d, m } = partes(iso); return pad(d) + '/' + pad(m); }
function nomeDia(iso) {
  const h = hoje();
  if (iso === h) return 'Hoje';
  if (iso === somaDias(h, -1)) return 'Ontem';
  const { y, m, d } = partes(iso);
  return SEMANA[new Date(y, m - 1, d).getDay()] + ', ' + dataCurta(iso);
}
function somaDias(iso, n) { const { y, m, d } = partes(iso); return isoDe(new Date(y, m - 1, d + n)); }

let _avisoTempo;
function aviso(msg) {
  const el = $('#aviso');
  el.textContent = msg;
  el.classList.add('mostrar');
  clearTimeout(_avisoTempo);
  _avisoTempo = setTimeout(() => el.classList.remove('mostrar'), 2600);
}

/* =========================================================
   3. CADASTROS PADRÃO
   ========================================================= */
const CATEGORIAS_PADRAO = [
  ['mercado', '🛒', 'Mercado', 'despesa'], ['alimentacao', '🍽️', 'Alimentação', 'despesa'],
  ['transporte', '🚗', 'Transporte', 'despesa'], ['moradia', '🏠', 'Moradia', 'despesa'],
  ['contas', '💡', 'Contas da casa', 'despesa'], ['saude', '💊', 'Saúde', 'despesa'],
  ['lazer', '🎉', 'Lazer', 'despesa'], ['educacao', '📚', 'Educação', 'despesa'],
  ['compras', '🛍️', 'Compras', 'despesa'], ['assinaturas', '📱', 'Assinaturas', 'despesa'],
  ['outros', '📦', 'Outros', 'despesa'],
  ['salario', '💰', 'Salário', 'receita'], ['extra', '➕', 'Renda extra', 'receita'],
];
// Palavras que ajudam a adivinhar a categoria ("35 almoço" -> Alimentação)
const PALAVRAS = {
  mercado: ['mercado', 'supermercado', 'feira', 'atacadao', 'assai', 'hortifruti', 'acougue'],
  alimentacao: ['almoco', 'jantar', 'lanche', 'cafe', 'ifood', 'restaurante', 'pizza', 'padaria', 'delivery', 'hamburguer', 'marmita', 'sorvete', 'acai'],
  transporte: ['uber', '99', 'gasolina', 'combustivel', 'onibus', 'metro', 'estacionamento', 'pedagio', 'passagem', 'oficina', 'etanol'],
  moradia: ['aluguel', 'condominio', 'iptu'],
  contas: ['luz', 'agua', 'internet', 'energia', 'gas', 'telefone', 'celular conta'],
  saude: ['farmacia', 'remedio', 'medico', 'consulta', 'dentista', 'exame', 'academia', 'plano de saude'],
  lazer: ['cinema', 'bar', 'show', 'festa', 'jogo', 'viagem', 'passeio', 'cerveja'],
  educacao: ['curso', 'livro', 'faculdade', 'apostila', 'escola', 'concurso'],
  assinaturas: ['netflix', 'spotify', 'assinatura', 'streaming', 'prime', 'disney', 'youtube'],
  compras: ['roupa', 'tenis', 'sapato', 'loja', 'presente', 'shopee', 'mercado livre', 'amazon', 'shein'],
  salario: ['salario', 'pagamento do mes'],
  extra: ['freela', 'extra', 'venda', 'pix recebido'],
};
const PAGAMENTOS = { pix: 'Pix', dinheiro: 'Dinheiro', debito: 'Débito', credito: '💳 Crédito', boleto: 'Boleto/carnê', cartao: 'Cartão' };
// Cores dos cartões, todas da mesma família da paleta (as chaves antigas continuam valendo)
const CORES_CARTAO = {
  roxo: 'linear-gradient(135deg,#3E5A3C,#1F2A1E)', verde: 'linear-gradient(135deg,#6E9152,#2F4A2D)',
  azul: 'linear-gradient(135deg,#2F5E6E,#1F2A1E)', laranja: 'linear-gradient(135deg,#9C5A35,#3A2A1E)',
  preto: 'linear-gradient(135deg,#3A403A,#141814)', rosa: 'linear-gradient(135deg,#8A5A63,#2E1F22)',
};
const NOMES_COR = { roxo: 'Floresta', verde: 'Sálvia', azul: 'Petróleo', laranja: 'Terracota', preto: 'Grafite', rosa: 'Vinho' };

const cat = (id) => S.categorias.find(c => c.id === id);
const cartaoDe = (id) => S.cartoes.find(c => c.id === id);
const pessoaDe = (id) => S.pessoas.find(p => p.id === id);
const metaDe = (id) => S.metas.find(m => m.id === id);
const pessoaPadrao = () => pessoaDe(CFG.pessoaPadrao) || S.pessoas[0];
// Gasto "A PAGAR" (pendente) ainda não saiu do bolso: entra em "Contas a pagar" até marcar PAGO
const ehSaida = (l) => (l.tipo === 'despesa' || l.tipo === 'guardado') && !l.pendente;
const aPagarAte = (ym) => S.lancamentos.filter(l => l.pendente && l.tipo === 'despesa' && mesDe(l.data) <= ym);
// Pessoa marcada "Me paga de volta": o que ela gasta vira dívida e não conta nos SEUS gastos
const pagaDeVolta = (pessoaId) => !!pessoaDe(pessoaId)?.reembolsa;
const ehDeOutro = (l) => l.tipo === 'despesa' && pagaDeVolta(l.pessoaId);
const meus = (ls) => ls.filter(l => !ehDeOutro(l));
const arred = (v) => Math.round(v * 100) / 100;

// Quanto uma pessoa te deve. Parcelas viram dívida aos poucos: cada uma quando chega a data dela.
function dividaDe(pessoaId) {
  const h = hoje();
  const gastos = S.lancamentos.filter(l => l.pessoaId === pessoaId && l.tipo === 'despesa');
  const ate = gastos.filter(l => l.data <= h);
  const futuros = gastos.filter(l => l.data > h);
  const pagamentos = S.acertos.filter(a => a.pessoaId === pessoaId).sort((a, b) => b.data.localeCompare(a.data));
  const gastou = soma(ate, l => l.valor), pagou = soma(pagamentos, a => a.valor);
  // Por fatura do cartão (para cobrar quando a fatura chegar)
  const faturas = {};
  for (const l of gastos) {
    const c = l.pagamento === 'cartao' ? cartaoDe(l.cartaoId) : null;
    const ym = c ? l.faturaMes : mesDe(l.data);
    const chave = (c ? c.id : l.pagamento === 'credito' ? 'credito' : 'outros') + '|' + ym;
    const nome = c ? '💳 ' + c.nome : l.pagamento === 'credito' ? '💳 Crédito' : 'Pix, dinheiro e outros';
    (faturas[chave] = faturas[chave] || { nome, ym, total: 0, itens: 0 }).total += l.valor;
    faturas[chave].itens++;
  }
  return {
    gastou: arred(gastou), pagou: arred(pagou), deve: arred(gastou - pagou),
    futuro: arred(soma(futuros, l => l.valor)), pagamentos,
    faturas: Object.values(faturas).sort((a, b) => b.ym.localeCompare(a.ym) || a.nome.localeCompare(b.nome)),
  };
}
function nomePagamento(l) {
  if (l.pagamento === 'cartao') return '💳 ' + (cartaoDe(l.cartaoId)?.nome || 'Cartão');
  return PAGAMENTOS[l.pagamento] || '';
}

/* =========================================================
   4. CÁLCULOS
   ========================================================= */
// Cartão: em qual fatura (mês do vencimento) cai uma compra feita em "iso"
function faturaDaCompra(c, iso) {
  const { y, m, d } = partes(iso);
  const fechamento = new Date(y, m - 1 + (d > c.fechamento ? 1 : 0), 1);
  const venc = c.vencimento > c.fechamento ? fechamento : new Date(fechamento.getFullYear(), fechamento.getMonth() + 1, 1);
  return venc.getFullYear() + '-' + pad(venc.getMonth() + 1);
}
function vencimentoDe(c, ym) {
  const [y, m] = ym.split('-').map(Number);
  return ym + '-' + pad(Math.min(c.vencimento, diasNoMes(y, m)));
}
// A próxima fatura que ainda vai vencer (hoje ou depois)
function faturaAtual(c) {
  const h = hoje();
  let ym = mesDe(h);
  if (vencimentoDe(c, ym) < h) ym = somaMesYM(ym, 1);
  return ym;
}
function comprasDaFatura(c, ym) {
  return S.lancamentos.filter(l => l.cartaoId === c.id && l.pagamento === 'cartao' && l.faturaMes === ym && l.tipo === 'despesa');
}
// Pagamento da fatura marcado por você (pode ser antes de fechar). Fica guardado no cartão: c.pagas = { 'AAAA-MM': {valor, data} }
const pagoFatura = (c, ym) => c.pagas?.[ym]?.valor || 0;
function situacaoFatura(c, ym) {
  const total = arred(soma(comprasDaFatura(c, ym), l => l.valor));
  const pago = pagoFatura(c, ym);
  const falta = arred(Math.max(0, total - pago));
  const venc = vencimentoDe(c, ym);
  // Fatura vencida há até 15 dias e sem marcar PAGO: pergunta se já pagou (as mais antigas o app considera pagas)
  const vencida = !pago && total > 0 && venc < hoje() && diasEntre(venc, hoje()) <= 15;
  return { total, pago, falta, venc, quitada: pago > 0 && falta < 0.01, vencida };
}
function limiteUsado(c) {
  const atual = faturaAtual(c);
  const meses = new Set(S.lancamentos.filter(l => l.cartaoId === c.id && l.pagamento === 'cartao' && l.faturaMes >= atual).map(l => l.faturaMes));
  return soma([...meses], ym => situacaoFatura(c, ym).falta); // o que você já pagou libera o limite
}
function statusFatura(c, ym) {
  const atual = faturaAtual(c), s = situacaoFatura(c, ym);
  if (s.quitada) return ['Paga ✓', 'verde'];
  if (s.pago > 0) return ['Falta ' + din(s.falta), 'amarelo'];
  if (s.vencida) return ['Vencida', 'vermelho'];
  if (ym < atual) return ['Paga', 'verde'];
  if (ym === atual) return faturaDaCompra(c, hoje()) === atual ? ['Aberta', 'roxo'] : ['Fechada', 'amarelo'];
  return ['Futura', ''];
}
function formPagarFatura(cid, ym) {
  const c = cartaoDe(cid);
  if (!c) return;
  const s = situacaoFatura(c, ym);
  abrirModal(`Pagar fatura ${c.nome}`, `<form autocomplete="off">
    <p class="apagado" style="margin-bottom:12px">Fatura de ${nomeMes(ym)} · vence ${dataCurta(s.venc)} · total ${din(s.total)}${s.pago ? ` · já pago ${din(s.pago)}` : ''}</p>
    <div class="campo campo-valor"><label for="fp-valor">Quanto você pagou (R$)</label><input id="fp-valor" name="valor" inputmode="decimal" required value="${valorCampo(s.falta || s.total)}"></div>
    ${campo('Data', `<input type="date" name="data" value="${hoje()}" required>`)}
    <p class="apagado" style="font-size:.85rem">Pode marcar antes da fatura fechar. Se entrar mais compra depois, o app mostra quanto ainda falta.</p>
    <div class="botoes"><button class="btn primario">✓ PAGO</button></div>
  </form>`, async (fd) => {
    const valor = lerValor(fd.get('valor'));
    if (!(valor > 0)) { aviso('Digite o valor pago.'); return false; }
    const pagas = { ...(c.pagas || {}) };
    pagas[ym] = { valor: arred(pagoFatura(c, ym) + valor), data: fd.get('data') || hoje() };
    await guardar('cartoes', { ...c, pagas });
    aviso('Fatura marcada como PAGA ✓');
    render();
  });
}
function melhorCartaoHoje() {
  if (!S.cartoes.length) return null;
  let melhor = null;
  for (const c of S.cartoes) {
    const venc = vencimentoDe(c, faturaDaCompra(c, hoje()));
    if (!melhor || venc > melhor.venc) melhor = { c, venc };
  }
  return melhor;
}

function contasDoMes(ym) {
  const h = hoje();
  const [y, m] = ym.split('-').map(Number);
  // "inicio": conta criada pelo "Repetir todo mês" só vale a partir do mês em que foi criada
  return S.contasFixas.filter(c => c.ativa !== false && (!c.inicio || ym >= c.inicio)).map(c => {
    const venc = ym + '-' + pad(Math.min(c.dia, diasNoMes(y, m)));
    const pago = S.lancamentos.find(l => l.contaFixaId === c.id && mesDe(l.data) === ym);
    const status = pago ? 'paga' : (venc < h ? 'atrasada' : 'pendente');
    return { conta: c, venc, pago, status, dias: diasEntre(h, venc) };
  }).sort((a, b) => a.venc.localeCompare(b.venc));
}

// Compromissos = contas fixas, parcelas de compras antigas e dinheiro guardado em metas.
// Eles não contam como "gasto do dia": são reservados do mês inteiro.
const ehCompromisso = (l) => !!l.contaFixaId || !!l.combinadoId || l.parcela > 1 || l.tipo === 'guardado';

// "Pode gastar hoje" = (entradas − compromissos − outros gastos antes de hoje) ÷ dias que faltam − gastos de hoje
function calcHoje() {
  const h = hoje(), ym = mesDe(h);
  const doMes = meus(S.lancamentos.filter(l => mesDe(l.data) === ym)); // gastos de quem te paga de volta ficam fora
  const entradas = soma(doMes.filter(l => l.tipo === 'receita'), l => l.valor);
  const saidas = soma(doMes.filter(ehSaida), l => l.valor);
  const pendentes = soma(contasDoMes(ym).filter(x => x.status !== 'paga'), x => x.conta.valor)
    + soma(devoAte(ym), x => x.cb.valorParcela) // parcelas que eu devo (ex.: moto da mãe) e ainda não paguei
    + soma(meus(aPagarAte(ym)), l => l.valor);   // gastos marcados "A PAGAR"
  const compromissos = soma(doMes.filter(l => ehSaida(l) && ehCompromisso(l)), l => l.valor) + pendentes;
  const variaveis = doMes.filter(l => ehSaida(l) && !ehCompromisso(l));
  const gastoAntes = soma(variaveis.filter(l => l.data < h), l => l.valor);
  const gastoHoje = soma(variaveis.filter(l => l.data >= h), l => l.valor);
  const { y, m, d } = partes(h);
  const ultimoDia = diasNoMes(y, m);
  const dias = ultimoDia - d + 1;
  const porDia = (entradas - compromissos - gastoAntes) / dias;
  return {
    entradas, saidas, pendentes, compromissos, gastoAntes, gastoHoje, dias, ultimoDia, porDia,
    hojeV: Math.round((porDia - gastoHoje) * 100) / 100,
    sobra: Math.round((entradas - saidas - pendentes) * 100) / 100,
  };
}
function gastoPorCategoria(ym) {
  const mapa = {};
  for (const l of S.lancamentos) {
    if (l.tipo === 'despesa' && !l.pendente && mesDe(l.data) === ym && !ehDeOutro(l)) mapa[l.categoriaId] = (mapa[l.categoriaId] || 0) + l.valor;
  }
  return mapa;
}
function corPct(p) { return p >= 100 ? 'vermelho' : p >= 80 ? 'amarelo' : 'verde'; }

/* =========================================================
   5. NAVEGAÇÃO
   ========================================================= */
const TELAS = { inicio: telaInicio, extrato: telaExtrato, cartoes: telaCartoes, pessoas: telaPessoas, dividas: telaDividas, mais: telaMais };
function rotaAtual() { const [aba, sub] = (location.hash.slice(1) || 'inicio').split('/'); return { aba: TELAS[aba] ? aba : 'inicio', sub }; }
function render() {
  const { aba, sub } = rotaAtual();
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('ativo', a.dataset.aba === aba));
  $('#tela').innerHTML = TELAS[aba](sub);
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

/* =========================================================
   6. TELA INÍCIO
   ========================================================= */
function telaInicio() {
  const h = hoje(), ym = mesDe(h);
  const c = calcHoje();
  const p = pessoaPadrao();
  const semEntrada = c.entradas <= 0;
  const cor = semEntrada ? 'apagado' : c.hojeV < 0 ? 'vermelho' : c.sobra < c.entradas * 0.15 ? 'amarelo' : 'verde';
  const pctUsado = c.entradas > 0 ? Math.min(100, (c.saidas / c.entradas) * 100) : 0;

  let nota;
  if (semEntrada) nota = 'Lance o que você recebeu este mês (botão + → Entrada) para eu calcular.';
  else if (c.hojeV < 0) nota = 'Você passou do ideal de hoje. Amanhã o valor se ajusta.';
  else nota = `Sobram ${din(Math.max(0, c.sobra))} para ${c.dias} ${c.dias === 1 ? 'dia' : 'dias'} (até dia ${c.ultimoDia}).`;

  return `
  <div class="topo">
    <div><h1>Olá, ${esc(p?.nome || '')}</h1><div class="sub">${nomeMes(ym, true)}</div></div>
    <div style="display:flex;gap:8px">
      ${syncConfigurado() ? `<a class="btn-icone" href="#mais/sync" title="${esc(textoStatusSync()[0])}" aria-label="Sincronização: ${esc(textoStatusSync()[0])}" style="display:flex;align-items:center;justify-content:center;text-decoration:none">${textoStatusSync()[2]}</a>` : ''}
      ${CFG.pinHash ? '<button class="btn-icone" data-acao="travar" aria-label="Travar app">🔒</button>' : ''}
    </div>
  </div>
  <div class="grade grade-2">
    <section class="bloco destaque">
      <div class="bloco-titulo"><span class="rotulo">Pode gastar hoje</span><button class="link" data-acao="explicar">Como é calculado?</button></div>
      <div class="valor ${cor}">${semEntrada ? '—' : din(c.hojeV)}</div>
      <div class="barra"><i class="bg-${corPct(pctUsado)}" style="width:${pctUsado}%"></i></div>
      <div class="nota">${nota}</div>
      <div class="grade-3" style="margin-top:14px">
        <div class="mini"><div class="rotulo">Entrou</div><div class="num azul">${din(c.entradas)}</div></div>
        <div class="mini"><div class="rotulo">Saiu</div><div class="num vermelho">${din(c.saidas)}</div></div>
        <div class="mini"><div class="rotulo">Contas a pagar</div><div class="num amarelo">${din(c.pendentes)}</div></div>
      </div>
    </section>
    <section class="bloco">
      <div class="bloco-titulo"><span>Próximas contas</span><a href="#mais/contas">Ver todas</a></div>
      ${htmlProximasContas()}
    </section>
  </div>
  <div style="margin-top:14px">${htmlAlertas()}</div>
  ${htmlPassos()}
  ${htmlMelhorCartao()}
  <div class="grade grade-2" style="margin-top:14px">
    <section class="bloco">
      <div class="bloco-titulo"><span>Categorias do mês</span><a href="#mais/categorias">Orçamentos</a></div>
      ${htmlCategoriasMes(ym, 6)}
    </section>
    <section class="bloco">
      <div class="bloco-titulo"><span>Últimos lançamentos</span><a href="#extrato">Ver extrato</a></div>
      ${htmlUltimos()}
    </section>
  </div>
  ${S.metas.length ? `<section class="bloco" style="margin-top:14px">
      <div class="bloco-titulo"><span>Metas</span><a href="#mais/metas">Ver metas</a></div>
      ${S.metas.slice(0, 3).map(htmlMetaMini).join('')}
    </section>` : ''}`;
}

function htmlPassos() {
  if (CFG.ocultarPassos) return '';
  const ym = mesDe(hoje());
  const passos = [
    ...(syncConfigurado() ? [['Entrar com Google para sincronizar os aparelhos', syncLogado(), 'go:#mais/sync']] : []),
    ['Lançar o que você recebeu este mês', S.lancamentos.some(l => l.tipo === 'receita' && mesDe(l.data) === ym), 'receita'],
    ['Cadastrar seus cartões de crédito', S.cartoes.length > 0, 'go:#cartoes'],
    ['Cadastrar contas fixas (aluguel, internet…)', S.contasFixas.length > 0, 'go:#mais/contas'],
    ['Definir quanto pode gastar por categoria', S.categorias.some(c => c.orcamento > 0), 'go:#mais/categorias'],
    ['Criar um PIN para proteger o app', !!CFG.pinHash, 'go:#mais/seguranca'],
    ['Instalar o app na tela inicial', !!CFG.instalado || matchMedia('(display-mode: standalone)').matches, 'instalar'],
  ];
  const feitos = passos.filter(p => p[1]).length;
  if (feitos === passos.length) return '';
  return `<section class="bloco">
    <div class="bloco-titulo"><span>Primeiros passos · ${feitos} de ${passos.length}</span><button class="link" data-acao="ocultar-passos">Ocultar</button></div>
    ${passos.map(([txt, ok, alvo]) => `<div class="passo ${ok ? 'feito' : ''}" data-acao="passo" data-alvo="${alvo}">
      <span class="bola">${ok ? '✓' : ''}</span><span class="txt">${txt}</span></div>`).join('')}
  </section>`;
}

function htmlAlertas() {
  const h = hoje(), ym = mesDe(h);
  const lista = [];
  for (const x of contasDoMes(ym)) {
    if (x.status === 'atrasada') lista.push(['vermelho', '⚠️', `<b>${esc(x.conta.nome)}</b> venceu dia ${dataCurta(x.venc)} (${din(x.conta.valor)})`, x.conta.id]);
    else if (x.status === 'pendente' && x.dias <= 2) lista.push(['', '⏰', `<b>${esc(x.conta.nome)}</b> vence ${x.dias === 0 ? 'hoje' : x.dias === 1 ? 'amanhã' : 'em 2 dias'} (${din(x.conta.valor)})`, x.conta.id]);
  }
  const gastos = gastoPorCategoria(ym);
  for (const c of S.categorias) {
    if (!(c.orcamento > 0)) continue;
    const pct = ((gastos[c.id] || 0) / c.orcamento) * 100;
    if (pct >= 100) lista.push(['vermelho', c.icone, `<b>${esc(c.nome)}</b> passou do orçamento: ${din(gastos[c.id])} de ${din(c.orcamento)}`]);
    else if (pct >= 80) lista.push(['', c.icone, `<b>${esc(c.nome)}</b> já usou ${Math.round(pct)}% do orçamento`]);
  }
  for (const c of S.cartoes) {
    if (!(c.limite > 0)) continue;
    const pct = (limiteUsado(c) / c.limite) * 100;
    if (pct >= 80) lista.push([pct >= 100 ? 'vermelho' : '', '💳', `Cartão <b>${esc(c.nome)}</b> com ${Math.round(pct)}% do limite usado`]);
  }
  const agora = new Date();
  const lancouHoje = S.lancamentos.some(l => (l.criadoEm || '').slice(0, 10) === h);
  for (const c of S.cartoes) {
    const ant = somaMesYM(faturaAtual(c), -1), sa = situacaoFatura(c, ant);
    if (sa.vencida) lista.push(['vermelho', '💳', `Fatura <b>${esc(c.nome)}</b> venceu dia ${dataCurta(sa.venc)} (${din(sa.total)}). Já pagou?`, null, 'fat:' + c.id + ':' + ant]);
    const atual = faturaAtual(c), s = situacaoFatura(c, atual);
    if (s.falta > 0 && diasEntre(h, s.venc) <= 2) lista.push(['', '💳', `Fatura <b>${esc(c.nome)}</b> ${s.venc === h ? 'vence hoje' : 'vence dia ' + dataCurta(s.venc)}: ${din(s.falta)}`, null, 'fat:' + c.id + ':' + atual]);
  }
  for (const l of S.lancamentos.filter(x => x.pendente && diasEntre(h, x.data) <= 2)) {
    const venceu = l.data < h;
    lista.push([venceu ? 'vermelho' : '', '⏳', `<b>${esc(l.descricao)}</b> ${venceu ? 'venceu dia ' + dataCurta(l.data) : l.data === h ? 'vence hoje' : 'vence dia ' + dataCurta(l.data)} (${din(l.valor)})`, null, 'pago:' + l.id]);
  }
  for (const cb of S.combinados) {
    const pr = resumoCb(cb).proxima;
    if (!pr || diasEntre(h, pr.venc) > 2) continue;
    const venceu = pr.venc < h, quando = venceu ? `venceu dia ${dataCurta(pr.venc)}` : pr.venc === h ? 'vence hoje' : `vence dia ${dataCurta(pr.venc)}`;
    if (cb.tipo === 'pagar') lista.push([venceu ? 'vermelho' : '', '📤', `Parcela ${pr.n}/${cb.parcelas} de <b>${esc(cb.descricao)}</b> (${esc(cb.pessoa)}) ${quando}: ${din(cb.valorParcela)}`, null, 'cbp:' + cb.id]);
    else lista.push(['azul', '📥', `<b>${esc(cb.pessoa)}</b>: parcela ${pr.n}/${cb.parcelas} de ${esc(cb.descricao)} ${quando}: ${din(cb.valorParcela)}`, null, 'cbr:' + cb.id]);
  }
  for (const p of S.pessoas.filter(x => x.reembolsa)) {
    const d = dividaDe(p.id);
    if (d.deve >= 0.01) lista.push(['azul', '💰', `<b>${esc(p.nome)}</b> te deve ${din(d.deve)}`, null, 'divida:' + p.id]);
  }
  if (agora.getHours() >= 19 && !lancouHoje && S.lancamentos.length) {
    lista.push(['azul', '📝', 'Lançou seus gastos de hoje?', null, 'novo']);
  }
  if (S.lancamentos.length >= 5) {
    const dias = CFG.ultimoBackup ? diasEntre(CFG.ultimoBackup, h) : 999;
    if (dias >= 7) lista.push(['azul', '☁️', CFG.ultimoBackup ? `Último backup há ${dias} dias.` : 'Você ainda não fez backup dos seus dados.', null, 'backup']);
  }
  // No máximo 4 avisos, os vermelhos primeiro, para não poluir a tela
  lista.sort((a, b) => (b[0] === 'vermelho') - (a[0] === 'vermelho'));
  return lista.slice(0, 4).map(([cor, ic, txt, contaId, acao]) => `
    <div class="alerta ${cor}"><span class="ic">${ic}</span><span>${txt}</span>
      ${contaId ? `<button class="btn pequeno" data-acao="pagar-conta" data-id="${contaId}">Pagar</button>` : ''}
      ${acao === 'novo' ? '<button class="btn pequeno" data-acao="novo">Lançar</button>' : ''}
      ${acao === 'backup' ? '<a class="btn pequeno" href="#mais/backup">Fazer</a>' : ''}
      ${acao?.startsWith('cbp:') || acao?.startsWith('cbr:') ? `<button class="btn pequeno" data-acao="cb-pagar" data-id="${acao.slice(4)}">${acao.startsWith('cbp:') ? 'Paguei' : 'Recebi'}</button>` : ''}
      ${acao?.startsWith('fat:') ? `<button class="btn pequeno" data-acao="fatura-pago" data-id="${acao.split(':')[1]}" data-ym="${acao.split(':')[2]}">PAGO</button>` : ''}
      ${acao?.startsWith('pago:') ? `<button class="btn pequeno" data-acao="marcar-pago" data-id="${acao.slice(5)}">PAGO</button>` : ''}
      ${acao?.startsWith('divida:') ? `<button class="btn pequeno" data-acao="ver-divida" data-id="${acao.slice(7)}">Ver</button>` : ''}
    </div>`).join('');
}

function htmlProximasContas() {
  const h = hoje(), ym = mesDe(h);
  const itens = contasDoMes(ym).filter(x => x.status !== 'paga').map(x => ({
    ic: cat(x.conta.categoriaId)?.icone || '🧾', nome: x.conta.nome, valor: x.conta.valor, venc: x.venc,
    status: x.status, acao: `data-acao="pagar-conta" data-id="${x.conta.id}"`,
  }));
  for (const c of S.cartoes) {
    const atual = faturaAtual(c);
    // Fatura que venceu e você não marcou PAGO
    const ant = somaMesYM(atual, -1), sa = situacaoFatura(c, ant);
    if (sa.vencida) itens.push({ ic: '💳', nome: 'Fatura ' + c.nome, valor: sa.total, venc: sa.venc, status: 'atrasada', acao: `data-acao="fatura-pago" data-id="${c.id}" data-ym="${ant}"` });
    // A fatura que vem (se já pagou antes de fechar, mostra a seguinte)
    for (const ymF of [atual, somaMesYM(atual, 1)]) {
      const s = situacaoFatura(c, ymF);
      if (s.falta > 0) {
        itens.push({ ic: '💳', nome: 'Fatura ' + c.nome + (s.pago ? ' (resto)' : ''), valor: s.falta, venc: s.venc, status: 'pendente', acao: `data-acao="ver-cartao" data-id="${c.id}"` });
        break;
      }
      if (!s.quitada) break;
    }
  }
  for (const l of aPagarAte(somaMesYM(ym, 1)).filter(l => mesDe(l.data) <= ym || diasEntre(h, l.data) <= 10)) {
    itens.push({ ic: '⏳', nome: l.descricao, valor: l.valor, venc: l.data, status: l.data < h ? 'atrasada' : 'pendente', acao: `data-acao="marcar-pago" data-id="${l.id}"` });
  }
  for (const { cb, p } of devoAte(ym)) {
    itens.push({ ic: '📤', nome: `${cb.descricao} (${cb.pessoa}) ${p.n}/${cb.parcelas}`, valor: cb.valorParcela, venc: p.venc,
      status: p.venc < h ? 'atrasada' : 'pendente', acao: `data-acao="cb-pagar" data-id="${cb.id}"` });
  }
  itens.sort((a, b) => a.venc.localeCompare(b.venc));
  if (!itens.length) {
    return `<div class="vazio"><span class="grande">🎉</span>Nenhuma conta pendente.<br><a class="link" href="#mais/contas">Cadastrar contas fixas</a></div>`;
  }
  return `<ul class="lista">${itens.slice(0, 5).map(x => {
    const d = diasEntre(h, x.venc);
    const quando = x.status === 'atrasada' ? '<span class="vermelho">atrasada</span>' : d === 0 ? '<span class="amarelo">hoje</span>' : d <= 2 ? `<span class="amarelo">dia ${dataCurta(x.venc)}</span>` : `dia ${dataCurta(x.venc)}`;
    return `<li class="item" ${x.acao}><div class="ic">${x.ic}</div><div class="meio"><div class="tit">${esc(x.nome)}</div><div class="det">${quando}</div></div><div class="dir">${din(x.valor)}</div></li>`;
  }).join('')}</ul>`;
}

function htmlMelhorCartao() {
  const m = melhorCartaoHoje();
  if (!m || S.cartoes.length < 2) return '';
  return `<div class="alerta verde" style="margin-top:14px"><span class="ic">💡</span>
    <span>Melhor cartão para comprar hoje: <b>${esc(m.c.nome)}</b> — você só paga em ${dataCurta(m.venc)}.</span></div>`;
}

function htmlCategoriasMes(ym, limite) {
  const gastos = gastoPorCategoria(ym);
  let cats = S.categorias.filter(c => c.tipo === 'despesa' && (c.orcamento > 0 || gastos[c.id] > 0))
    .sort((a, b) => (gastos[b.id] || 0) - (gastos[a.id] || 0));
  if (limite) cats = cats.slice(0, limite);
  if (!cats.length) return `<div class="vazio"><span class="grande">📊</span>Seus gastos por categoria aparecem aqui.</div>`;
  return cats.map(c => {
    const g = gastos[c.id] || 0;
    if (c.orcamento > 0) {
      const pct = (g / c.orcamento) * 100;
      return `<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between"><span>${c.icone} ${esc(c.nome)}</span>
        <span class="${pct >= 100 ? 'vermelho' : 'apagado'}">${din(g)} / ${din(c.orcamento)}</span></div>
        <div class="barra fina"><i class="bg-${corPct(pct)}" style="width:${Math.min(100, pct)}%"></i></div></div>`;
    }
    return `<div style="margin-bottom:10px;display:flex;justify-content:space-between"><span>${c.icone} ${esc(c.nome)}</span><span>${din(g)} <small class="apagado">sem limite</small></span></div>`;
  }).join('');
}

function ordenarLanc(a, b) { return b.data.localeCompare(a.data) || (b.criadoEm || '').localeCompare(a.criadoEm || ''); }
function htmlUltimos() {
  const h = hoje();
  const ls = S.lancamentos.filter(l => l.data <= h).sort(ordenarLanc).slice(0, 5);
  if (!ls.length) return `<div class="vazio"><span class="grande">✍️</span>Toque no <b>+</b> para lançar seu primeiro gasto.</div>`;
  return `<ul class="lista">${ls.map(itemLanc).join('')}</ul>`;
}

function itemLanc(l) {
  const c = cat(l.categoriaId);
  const ic = l.tipo === 'guardado' ? '🎯' : (c?.icone || '📦');
  const parc = l.totalParcelas > 1 ? ` <span class="apagado">(${l.parcela}/${l.totalParcelas})</span>` : '';
  const det = [
    l.tipo === 'guardado' ? 'Meta' : c?.nome,
    l.tipo === 'despesa' ? nomePagamento(l) : null,
    pessoaDe(l.pessoaId)?.nome,
    ...(l.etiquetas || []).map(t => '#' + t),
  ].filter(Boolean).map(esc).join(' · ');
  const cor = l.tipo === 'receita' ? 'azul' : l.tipo === 'guardado' ? 'roxo' : '';
  const sinal = l.tipo === 'receita' ? '+ ' : '− ';
  if (l.pendente) {
    const venceu = l.data < hoje();
    return `<li class="item" data-acao="editar-lanc" data-id="${l.id}">
    <div class="ic">${ic}</div>
    <div class="meio"><div class="tit">${esc(l.descricao)}${l.fotoId ? ' 📷' : ''}</div>
      <div class="det" style="white-space:normal"><span class="selo ${venceu ? 'vermelho' : 'amarelo'}" style="color:var(--${venceu ? 'vermelho' : 'amarelo'})">⏳ A PAGAR</span> ${venceu ? 'venceu' : 'vence'} ${dataCurta(l.data)}${det ? ' · ' + det : ''}</div></div>
    <div class="dir">${din(l.valor)}<button class="btn pequeno primario" data-acao="marcar-pago" data-id="${l.id}" style="display:flex;margin:6px 0 0 auto;min-height:32px;padding:3px 12px">✓ PAGO</button></div></li>`;
  }
  return `<li class="item" data-acao="editar-lanc" data-id="${l.id}">
    <div class="ic">${ic}</div>
    <div class="meio"><div class="tit">${esc(l.descricao)}${parc}${l.fotoId ? ' 📷' : ''}</div><div class="det">${det}</div></div>
    <div class="dir ${cor}">${sinal}${din(l.valor)}</div></li>`;
}

/* =========================================================
   7. TELA EXTRATO (com filtros por pessoa e cartão)
   ========================================================= */
const EX = { ym: null, pessoa: '', forma: '', tipo: '', busca: '' };
function telaExtrato() {
  if (!EX.ym) EX.ym = mesDe(hoje());
  return `
  <div class="topo"><h1>Extrato</h1>
    <div class="mes-nav"><button class="btn-icone" data-acao="ex-mes" data-n="-1" aria-label="Mês anterior">◀</button>
      <span>${nomeMes(EX.ym, true)}</span>
      <button class="btn-icone" data-acao="ex-mes" data-n="1" aria-label="Próximo mês">▶</button></div>
  </div>
  <input class="busca" type="search" id="ex-busca" placeholder="🔎 Buscar: nome, valor ou #etiqueta" value="${esc(EX.busca)}">
  <div class="filtros">
    <select data-filtro="pessoa" aria-label="Pessoa"><option value="">👥 Pessoas</option>
      ${S.pessoas.map(p => `<option value="${p.id}" ${EX.pessoa === p.id ? 'selected' : ''}>👤 ${esc(p.nome)}</option>`).join('')}</select>
    <select data-filtro="forma" aria-label="Forma de pagamento"><option value="">💳 Formas</option>
      <option value="cartoes" ${EX.forma === 'cartoes' ? 'selected' : ''}>Todo crédito</option>
      <option value="credito" ${EX.forma === 'credito' ? 'selected' : ''}>💳 Crédito (outro)</option>
      ${S.cartoes.map(c => `<option value="cartao:${c.id}" ${EX.forma === 'cartao:' + c.id ? 'selected' : ''}>💳 ${esc(c.nome)}</option>`).join('')}
      ${['pix', 'dinheiro', 'debito', 'boleto'].map(k => `<option value="${k}" ${EX.forma === k ? 'selected' : ''}>${PAGAMENTOS[k]}</option>`).join('')}</select>
    <select data-filtro="tipo" aria-label="Tipo"><option value="">Tudo</option>
      <option value="despesa" ${EX.tipo === 'despesa' ? 'selected' : ''}>Só gastos</option>
      <option value="receita" ${EX.tipo === 'receita' ? 'selected' : ''}>Só entradas</option>
      <option value="guardado" ${EX.tipo === 'guardado' ? 'selected' : ''}>Só metas</option></select>
  </div>
  <div id="ex-res">${htmlExtratoResultado()}</div>`;
}
function filtrarExtrato() {
  const termo = semAcento(EX.busca.trim());
  let ls = termo ? S.lancamentos.slice() : S.lancamentos.filter(l => mesDe(l.data) === EX.ym);
  if (EX.pessoa) ls = ls.filter(l => l.pessoaId === EX.pessoa);
  if (EX.tipo) ls = ls.filter(l => l.tipo === EX.tipo);
  if (EX.forma === 'cartoes') ls = ls.filter(ehCredito);
  else if (EX.forma.startsWith('cartao:')) ls = ls.filter(l => l.pagamento === 'cartao' && l.cartaoId === EX.forma.slice(7));
  else if (EX.forma) ls = ls.filter(l => l.pagamento === EX.forma);
  if (termo) {
    ls = ls.filter(l => semAcento([l.descricao, cat(l.categoriaId)?.nome, (l.etiquetas || []).map(t => '#' + t).join(' '),
      String(l.valor).replace('.', ','), pessoaDe(l.pessoaId)?.nome].join(' ')).includes(termo));
  }
  return ls.sort(ordenarLanc);
}
function htmlExtratoResultado() {
  const ls = filtrarExtrato();
  const ent = soma(ls.filter(l => l.tipo === 'receita'), l => l.valor);
  const sai = soma(ls.filter(ehSaida), l => l.valor);
  let html = `<div class="grade-3" style="margin-bottom:12px">
    <div class="mini"><div class="rotulo">Entradas</div><div class="num azul">${din(ent)}</div></div>
    <div class="mini"><div class="rotulo">Saídas</div><div class="num vermelho">${din(sai)}</div></div>
    <div class="mini"><div class="rotulo">Saldo</div><div class="num ${ent - sai < 0 ? 'vermelho' : 'verde'}">${din(ent - sai)}</div></div></div>`;
  if (EX.busca.trim()) html += `<p class="apagado" style="font-size:.85rem">${ls.length} resultado(s) em todos os meses.</p>`;
  if (!ls.length) return html + `<div class="bloco vazio"><span class="grande">🗂️</span>Nada encontrado aqui.</div>`;
  let diaAtual = '';
  html += '<section class="bloco" style="padding-top:4px">';
  for (const l of ls) {
    if (l.data !== diaAtual) {
      if (diaAtual) html += '</ul>';
      diaAtual = l.data;
      html += `<p class="dia">${nomeDia(l.data)}${EX.busca.trim() ? ' · ' + partes(l.data).y : ''}</p><ul class="lista">`;
    }
    html += itemLanc(l);
  }
  return html + '</ul></section>';
}

/* =========================================================
   8. TELA CARTÕES (faturas, limites e parcelas)
   ========================================================= */
const CT = { sel: null, aba: 'faturas', fatura: null, filtroParc: '' };
function telaCartoes() {
  return `
  <div class="topo"><h1>Cartões e parcelas</h1><button class="btn pequeno" data-acao="novo-cartao">＋ Cartão</button></div>
  <div class="segmento">
    <button class="${CT.aba === 'faturas' ? 'ativo' : ''}" data-acao="ct-aba" data-aba="faturas">💳 Faturas</button>
    <button class="${CT.aba === 'parcelas' ? 'ativo' : ''}" data-acao="ct-aba" data-aba="parcelas">🧾 Parcelas</button>
  </div>
  ${CT.aba === 'faturas' ? htmlFaturas() : htmlParcelas()}`;
}
function htmlFaturas() {
  if (!S.cartoes.length) {
    return `<div class="bloco vazio"><span class="grande">💳</span>Cadastre seus cartões para ver faturas, limites e o melhor dia de compra.
      <div class="botoes"><button class="btn primario" data-acao="novo-cartao">Cadastrar cartão</button></div></div>`;
  }
  if (!cartaoDe(CT.sel)) CT.sel = S.cartoes[0].id;
  const c = cartaoDe(CT.sel);
  const atual = faturaAtual(c);
  const ym = CT.fatura || atual;
  const compras = comprasDaFatura(c, ym).sort(ordenarLanc);
  const total = soma(compras, l => l.valor);
  const [st, stCor] = statusFatura(c, ym);
  const usado = limiteUsado(c);
  const pct = c.limite > 0 ? (usado / c.limite) * 100 : 0;
  const meses = Array.from({ length: 6 }, (_, i) => somaMesYM(atual, i - 1));
  const valores = meses.map(m => soma(comprasDaFatura(c, m), l => l.valor));
  const maior = Math.max(1, ...valores);
  const m = melhorCartaoHoje();

  return `
  <div class="chips" style="margin-bottom:14px">${S.cartoes.map(x => `<button class="chip ${x.id === c.id ? 'ativo' : ''}" data-acao="ct-sel" data-id="${x.id}">${esc(x.nome)}</button>`).join('')}</div>
  <div class="grade grade-2">
    <div>
      <div class="cartao-visual" style="background:${CORES_CARTAO[c.cor] || CORES_CARTAO.roxo}">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span class="nome">💳 ${esc(c.nome)}</span>
          <button class="btn pequeno" data-acao="editar-cartao" data-id="${c.id}">Editar</button></div>
        <div class="info" style="margin-top:10px">Fatura de ${nomeMes(ym)} · vence ${dataCurta(vencimentoDe(c, ym))} <span class="selo ${stCor}">${st}</span></div>
        <div class="val">${din(total)}</div>
        <div class="info">Fecha dia ${c.fechamento} · vence dia ${c.vencimento}</div>
        ${(() => {
          const s = situacaoFatura(c, ym);
          if (!s.total && !s.pago) return '';
          const pagar = s.falta > 0 ? `<button class="btn pequeno primario" data-acao="fatura-pago" data-id="${c.id}" data-ym="${ym}">✓ ${s.pago ? 'Pagar o resto' : 'PAGO'}</button>` : '';
          const info = s.pago ? `<span class="info">Pago ${din(s.pago)} em ${dataCurta(c.pagas[ym].data)}${s.falta > 0 ? ` · falta <b>${din(s.falta)}</b>` : ''}</span>` : '';
          const desfazer = s.pago ? `<button class="btn pequeno" data-acao="fatura-desfazer" data-id="${c.id}" data-ym="${ym}">↩ Desfazer</button>` : '';
          return `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;position:relative;z-index:1">${info}${pagar}${desfazer}</div>`;
        })()}
      </div>
      <section class="bloco">
        <div class="bloco-titulo"><span>Limite</span><span>${c.limite > 0 ? Math.round(pct) + '% usado' : 'sem limite cadastrado'}</span></div>
        ${c.limite > 0 ? `<div class="barra"><i class="bg-${corPct(pct)}" style="width:${Math.min(100, pct)}%"></i></div>
        <div style="display:flex;justify-content:space-between;font-size:.9rem"><span>Usado ${din(usado)}</span><span class="verde">Disponível ${din(c.limite - usado)}</span></div>
        <p class="apagado" style="font-size:.8rem;margin-top:4px">Limite total ${din(c.limite)} (inclui parcelas futuras)</p>` :
        '<button class="link" data-acao="editar-cartao" data-id="' + c.id + '">Adicionar limite</button>'}
      </section>
      ${m ? `<div class="alerta verde"><span class="ic">💡</span><span>Comprando hoje no <b>${esc(m.c.nome)}</b>, você só paga em <b>${dataCurta(m.venc)}</b>.</span></div>` : ''}
    </div>
    <div>
      <section class="bloco">
        <div class="bloco-titulo"><span>Faturas (toque para ver)</span></div>
        <div class="colunas">${meses.map((mm, i) => `<div class="col ${mm === ym ? 'ativo' : ''}" data-acao="ct-fatura" data-ym="${mm}">
          <b>${valores[i] ? din(valores[i]).replace(',00', '') : ''}</b><i style="height:${(valores[i] / maior) * 80}%"></i>${MESES[Number(mm.slice(5)) - 1]}</div>`).join('')}</div>
      </section>
      <section class="bloco">
        <div class="bloco-titulo"><span>Compras da fatura de ${nomeMes(ym)}</span><span>${compras.length}</span></div>
        ${compras.length ? `<ul class="lista">${compras.map(itemLanc).join('')}</ul>` : '<div class="vazio">Nenhuma compra nesta fatura.</div>'}
      </section>
    </div>
  </div>`;
}
function gruposParcelados() {
  const grupos = {};
  for (const l of S.lancamentos) if (l.grupoId) (grupos[l.grupoId] = grupos[l.grupoId] || []).push(l);
  return Object.values(grupos).map(ps => {
    ps.sort((a, b) => a.parcela - b.parcela);
    const primeira = ps[0];
    const c = primeira.pagamento === 'cartao' ? cartaoDe(primeira.cartaoId) : null;
    const paga = (l) => c ? l.faturaMes < faturaAtual(c) : l.data < hoje();
    const pagas = ps.filter(paga).length;
    const restantes = ps.filter(l => !paga(l));
    const ultima = ps[ps.length - 1];
    return {
      id: primeira.grupoId, ps, primeira, c, pagas, total: ps.length, faltam: restantes.length,
      valorParcela: primeira.valor, valorTotal: soma(ps, l => l.valor), aPagar: soma(restantes, l => l.valor),
      fim: c ? ultima.faturaMes : mesDe(ultima.data),
      proxima: restantes[0],
    };
  });
}
function htmlParcelas() {
  let gs = gruposParcelados();
  if (CT.filtroParc) gs = gs.filter(g => CT.filtroParc === 'outros' ? !g.c : g.c?.id === CT.filtroParc);
  const ativos = gs.filter(g => g.faltam > 0).sort((a, b) => a.fim.localeCompare(b.fim));
  const concluidos = gs.filter(g => g.faltam === 0);
  const porMes = soma(ativos, g => g.valorParcela);
  const filtros = `<div class="chips" style="margin-bottom:14px">
    <button class="chip ${!CT.filtroParc ? 'ativo' : ''}" data-acao="parc-filtro" data-id="">Todos</button>
    ${S.cartoes.map(c => `<button class="chip ${CT.filtroParc === c.id ? 'ativo' : ''}" data-acao="parc-filtro" data-id="${c.id}">${esc(c.nome)}</button>`).join('')}
    <button class="chip ${CT.filtroParc === 'outros' ? 'ativo' : ''}" data-acao="parc-filtro" data-id="outros">Outros</button></div>`;
  if (!ativos.length && !concluidos.length) {
    return filtros + `<div class="bloco vazio"><span class="grande">🧾</span>Nenhuma compra parcelada.<br>No botão <b>+</b>, escolha o número de parcelas ao lançar.
      <div class="botoes"><button class="btn primario" data-acao="novo">Lançar compra parcelada</button></div></div>`;
  }
  return filtros + `
  <div class="grade-3" style="margin-bottom:14px">
    <div class="mini"><div class="rotulo">Parcelamentos</div><div class="num">${ativos.length}</div></div>
    <div class="mini"><div class="rotulo">Por mês</div><div class="num roxo">${din(porMes)}</div></div>
    <div class="mini"><div class="rotulo">Ainda a pagar</div><div class="num vermelho">${din(soma(ativos, g => g.aPagar))}</div></div>
  </div>
  <section class="bloco"><div class="bloco-titulo"><span>Em andamento</span></div>
  ${htmlListaParcelas(ativos, true)}
  </section>
  ${concluidos.length ? `<p class="apagado" style="font-size:.85rem">✓ ${concluidos.length} parcelamento(s) já quitado(s).</p>` : ''}`;
}
function htmlListaParcelas(ativos, mostrarPessoa) {
  if (!ativos.length) return '<div class="vazio">Nenhum parcelamento em andamento. 🎉</div>';
  return `<ul class="lista">${ativos.map(g => {
    const pct = (g.pagas / g.total) * 100;
    const onde = g.c ? '💳 ' + esc(g.c.nome) : PAGAMENTOS[g.primeira.pagamento] || '';
    const quem = mostrarPessoa && S.pessoas.length > 1 ? ' · ' + esc(pessoaDe(g.primeira.pessoaId)?.nome || '') : '';
    return `<li class="item" data-acao="editar-lanc" data-id="${g.proxima.id}" style="align-items:flex-start">
      <div class="ic">${cat(g.primeira.categoriaId)?.icone || '🧾'}</div>
      <div class="meio"><div class="tit">${esc(g.primeira.descricao)}</div>
        <div class="det">${onde}${quem} · ${g.pagas} de ${g.total} pagas · termina ${nomeMes(g.fim)}</div>
        <div class="barra fina"><i class="bg-roxo" style="width:${pct}%"></i></div></div>
      <div class="dir">${din(g.valorParcela)}<small>faltam ${g.faltam} · ${din(g.aPagar)}</small></div></li>`;
  }).join('')}</ul>`;
}

/* =========================================================
   8c. TELA DÍVIDAS (me devem / eu devo, em parcelas)
   Ex.: irmão deve o terreno em 10x de 300; eu devo à mãe a moto em 15x de 100.
   ========================================================= */
const DV = { aba: 'receber' };
function parcelasDo(cb) {
  return Array.from({ length: cb.parcelas }, (_, i) => {
    const n = i + 1, ym = somaMesYM(cb.inicio, i);
    const [y, m] = ym.split('-').map(Number);
    return { n, ym, venc: ym + '-' + pad(Math.min(cb.dia || 10, diasNoMes(y, m))), paga: (cb.pagas || []).find(p => p.n === n) };
  });
}
function resumoCb(cb) {
  const ps = parcelasDo(cb), h = hoje();
  const abertas = ps.filter(p => !p.paga);
  return {
    ps, pagas: ps.length - abertas.length,
    feito: arred(soma(ps.filter(p => p.paga), p => p.paga.valor)),
    falta: arred(abertas.length * cb.valorParcela),
    proxima: abertas[0], atrasadas: abertas.filter(p => p.venc < h), quitado: !abertas.length,
  };
}
// Parcelas que EU devo e ainda não paguei, até o mês "ym" (entram em "Contas a pagar")
function devoAte(ym) {
  const out = [];
  for (const cb of S.combinados) {
    if (cb.tipo !== 'pagar') continue;
    for (const p of parcelasDo(cb)) if (!p.paga && p.ym <= ym) out.push({ cb, p });
  }
  return out;
}
function itemCb({ cb, r }) {
  const rec = cb.tipo === 'receber', p = r.proxima, h = hoje();
  const atrasada = p && p.venc < h;
  return `<li class="item" data-acao="cb-ver" data-id="${cb.id}" style="align-items:flex-start">
    <div class="ic">${rec ? '📥' : '📤'}</div>
    <div class="meio"><div class="tit">${esc(cb.descricao)} · ${esc(cb.pessoa)}</div>
      <div class="det" style="white-space:normal">${r.pagas} de ${cb.parcelas} ${rec ? 'recebidas' : 'pagas'}${p ? ` · ${atrasada ? `<span class="vermelho">venceu ${dataCurta(p.venc)}</span>` : 'próxima ' + dataCurta(p.venc)}` : ' · quitado ✓'}</div>
      <div class="barra fina"><i class="bg-${rec ? 'azul' : 'verde'}" style="width:${(r.pagas / cb.parcelas) * 100}%"></i></div>
      ${p ? `<button class="btn pequeno ${atrasada || p.ym <= mesDe(h) ? 'primario' : ''}" data-acao="cb-pagar" data-id="${cb.id}" style="margin-top:8px">✓ ${rec ? 'Recebi' : 'Paguei'} a ${p.n}ª</button>` : ''}
    </div>
    <div class="dir">${din(cb.valorParcela)}<small>${r.quitado ? 'quitado' : 'falta ' + din(r.falta)}</small></div></li>`;
}
function telaDividas() {
  const rec = DV.aba === 'receber', ym = mesDe(hoje());
  const lista = S.combinados.filter(c => c.tipo === DV.aba).map(cb => ({ cb, r: resumoCb(cb) }));
  const ativos = lista.filter(x => !x.r.quitado).sort((a, b) => a.r.proxima.venc.localeCompare(b.r.proxima.venc));
  const quitados = lista.filter(x => x.r.quitado);
  const falta = soma(ativos, x => x.r.falta);
  const doMes = soma(ativos, x => x.r.ps.filter(p => !p.paga && p.ym <= ym).length * x.cb.valorParcela);
  const feito = soma(lista, x => x.r.feito);
  // Pessoas que gastam no seu cartão e te pagam de volta (ex.: Amor)
  const devedores = rec ? S.pessoas.filter(p => p.reembolsa).map(p => ({ p, d: dividaDe(p.id) })) : [];
  return `
  <div class="topo"><h1>Dívidas</h1><button class="btn pequeno" data-acao="cb-novo" data-tipo="${DV.aba}">＋ ${rec ? 'A receber' : 'Eu devo'}</button></div>
  <div class="segmento">
    <button data-acao="dv-aba" data-id="receber" class="${rec ? 'ativo' : ''}">📥 Me devem</button>
    <button data-acao="dv-aba" data-id="pagar" class="${!rec ? 'ativo' : ''}">📤 Eu devo</button>
  </div>
  <section class="bloco destaque">
    <div class="bloco-titulo"><span class="rotulo">${rec ? 'Ainda vou receber' : 'Ainda devo'}</span></div>
    <div class="valor ${rec ? 'verde' : falta > 0 ? 'amarelo' : 'verde'}">${din(falta + (rec ? soma(devedores, x => Math.max(0, x.d.deve)) : 0))}</div>
    <div class="nota">${ativos.length ? `${ativos.length} ${ativos.length === 1 ? 'combinado' : 'combinados'} em aberto.` : rec ? 'Ninguém te deve parcelas agora.' : 'Você não deve nada parcelado. 🎉'}</div>
    <div class="grade-3" style="margin-top:14px">
      <div class="mini"><div class="rotulo">${rec ? 'Para receber' : 'Para pagar'} este mês</div><div class="num amarelo">${din(doMes)}</div></div>
      <div class="mini"><div class="rotulo">${rec ? 'Já recebi' : 'Já paguei'}</div><div class="num azul">${din(feito)}</div></div>
      <div class="mini"><div class="rotulo">Em parcelas</div><div class="num">${din(falta)}</div></div>
    </div>
  </section>
  ${devedores.length ? `<section class="bloco"><div class="bloco-titulo"><span>💳 Gastos no seu cartão</span><span>quem paga de volta</span></div><ul class="lista">
    ${devedores.map(({ p, d }) => `<li class="item" data-acao="ver-divida" data-id="${p.id}"><div class="ic">💰</div>
      <div class="meio"><div class="tit">${esc(p.nome)}</div><div class="det">${d.futuro > 0 ? 'Parcelas que ainda vêm: ' + din(d.futuro) : 'Gastos lançados no nome dela'}</div></div>
      <div class="dir ${d.deve > 0 ? 'vermelho' : 'verde'}">${d.deve > 0 ? din(d.deve) : 'Tudo pago ✓'}</div></li>`).join('')}</ul></section>` : ''}
  <section class="bloco"><div class="bloco-titulo"><span>${rec ? 'Me devem em parcelas' : 'Eu devo em parcelas'}</span><span>${ativos.length || ''}</span></div>
    ${ativos.length ? `<ul class="lista">${ativos.map(itemCb).join('')}</ul>` : `<div class="vazio"><span class="grande">${rec ? '📥' : '📤'}</span>
      ${rec ? 'Ex.: seu irmão te deve o terreno em 10x de R$ 300.' : 'Ex.: a moto no cartão da sua mãe, 15x de R$ 100.'}<br>
      <button class="btn primario" data-acao="cb-novo" data-tipo="${DV.aba}" style="margin-top:12px">＋ ${rec ? 'Cadastrar o que vou receber' : 'Cadastrar o que eu devo'}</button></div>`}
  </section>
  ${quitados.length ? `<section class="bloco"><div class="bloco-titulo"><span>✓ Quitados</span><span>${quitados.length}</span></div><ul class="lista">${quitados.map(itemCb).join('')}</ul></section>` : ''}`;
}
function formCombinado(op) {
  const cb = op.id ? S.combinados.find(x => x.id === op.id) : null;
  const tipo = cb?.tipo || op.tipo || 'receber', rec = tipo === 'receber';
  const dia = cb?.dia || partes(hoje()).d;
  abrirModal(cb ? 'Editar' : rec ? 'Novo: alguém me deve' : 'Novo: eu devo', `<form autocomplete="off">
    <div class="dupla">
      ${campo(rec ? 'Quem te deve' : 'Para quem você deve', `<input name="pessoa" required maxlength="25" list="lista-pessoas" placeholder="${rec ? 'Ex.: Irmão' : 'Ex.: Mãe'}" value="${esc(cb?.pessoa || '')}">
        <datalist id="lista-pessoas">${S.pessoas.map(p => `<option value="${esc(p.nome)}">`).join('')}</datalist>`)}
      ${campo('O que é', `<input name="descricao" required maxlength="30" placeholder="${rec ? 'Ex.: Terreno' : 'Ex.: Moto'}" value="${esc(cb?.descricao || '')}">`)}
    </div>
    <div class="dupla">
      ${campo('Valor de cada parcela', `<input name="valor" inputmode="decimal" placeholder="0,00" required value="${valorCampo(cb?.valorParcela)}">`)}
      ${campo('Quantas parcelas', `<input name="parcelas" type="number" min="1" max="360" required value="${cb?.parcelas || ''}" placeholder="Ex.: 10">`)}
    </div>
    <div class="dupla">
      ${campo('1ª parcela em', `<input name="inicio" type="month" required value="${cb?.inicio || mesDe(hoje())}">`)}
      ${campo('Vence todo dia', `<select name="dia">${Array.from({ length: 31 }, (_, i) => `<option ${i + 1 === dia ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>`)}
    </div>
    ${!cb ? campo('Parcelas que já foram pagas', '<input name="jaPagas" type="number" min="0" value="0">', 'Se já começou antes, diga quantas já foram (elas não viram lançamento).') : ''}
    ${campo('Observação', `<input name="obs" maxlength="50" placeholder="${rec ? 'Ex.: paga por Pix' : 'Ex.: no cartão da mãe'}" value="${esc(cb?.obs || '')}">`)}
    <p class="ajuda apagado" id="cb-resumo" style="margin:-4px 0 8px;font-size:.88rem"></p>
    <div class="botoes">${cb ? `<button type="button" class="btn perigo" data-acao="cb-apagar" data-id="${cb.id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    const valorParcela = lerValor(fd.get('valor')), parcelas = Math.round(Number(fd.get('parcelas')));
    if (!(valorParcela > 0)) { aviso('Digite o valor da parcela.'); return false; }
    if (!(parcelas >= 1)) { aviso('Digite quantas parcelas.'); return false; }
    const novo = {
      ...(cb || { pagas: [], criadoEm: new Date().toISOString() }), id: cb?.id || novoId(), tipo,
      pessoa: fd.get('pessoa').trim(), descricao: fd.get('descricao').trim(), valorParcela, parcelas,
      inicio: fd.get('inicio') || mesDe(hoje()), dia: Number(fd.get('dia')), obs: (fd.get('obs') || '').trim(),
    };
    novo.pagas = (novo.pagas || []).filter(p => p.n <= parcelas);
    if (!cb) {
      const ja = Math.min(parcelas, Math.max(0, Math.round(Number(fd.get('jaPagas')) || 0)));
      for (const p of parcelasDo(novo).slice(0, ja)) novo.pagas.push({ n: p.n, data: p.venc, valor: valorParcela, lancId: null });
    }
    await guardar('combinados', novo);
    DV.aba = tipo;
    aviso('Salvo ✓');
    if (location.hash !== '#dividas') location.hash = '#dividas'; else render();
  });
  const f = $('#modal-corpo form');
  const resumo = () => {
    const v = lerValor(f.valor.value), n = Number(f.parcelas.value);
    $('#cb-resumo').textContent = v > 0 && n > 0 ? `${n}x de ${din(v)} = ${din(v * n)} · última em ${nomeMes(somaMesYM(f.inicio.value || mesDe(hoje()), n - 1))}` : '';
  };
  ['valor', 'parcelas', 'inicio'].forEach(k => f[k].addEventListener('input', resumo));
  resumo();
}
function verCombinado(id) {
  const cb = S.combinados.find(x => x.id === id);
  if (!cb) return;
  const r = resumoCb(cb), rec = cb.tipo === 'receber', h = hoje();
  abrirModal(`${cb.descricao} · ${cb.pessoa}`, `
    <div class="grade-3" style="margin-bottom:14px">
      <div class="mini"><div class="rotulo">${rec ? 'Recebi' : 'Paguei'}</div><div class="num azul">${din(r.feito)}</div></div>
      <div class="mini"><div class="rotulo">Falta</div><div class="num amarelo">${din(r.falta)}</div></div>
      <div class="mini"><div class="rotulo">Parcelas</div><div class="num">${r.pagas} de ${cb.parcelas}</div></div>
    </div>
    ${cb.obs ? `<p class="apagado" style="margin-bottom:10px">📝 ${esc(cb.obs)}</p>` : ''}
    <ul class="lista">${r.ps.map(p => {
      const st = p.paga ? `<span class="verde">✓ ${rec ? 'recebida' : 'paga'} ${dataCurta(p.paga.data)}</span>` : p.venc < h ? '<span class="vermelho">atrasada</span>' : 'a vencer';
      return `<li class="item" style="cursor:default;padding:8px 0"><div class="meio"><div class="tit">${p.n}ª · ${nomeMes(p.ym)}</div><div class="det">vence ${dataCurta(p.venc)} · ${st}</div></div>
        <div class="dir ${p.paga ? 'apagado' : ''}">${din(p.paga ? p.paga.valor : cb.valorParcela)}</div></li>`;
    }).join('')}</ul>
    <div class="botoes" style="flex-direction:column">
      ${r.proxima ? `<button class="btn primario" data-acao="cb-pagar" data-id="${cb.id}">✓ ${rec ? 'Recebi' : 'Paguei'} a ${r.proxima.n}ª parcela</button>` : ''}
      ${r.pagas ? `<button class="btn" data-acao="cb-desfazer" data-id="${cb.id}">↩ Desfazer a última</button>` : ''}
      <button class="btn" data-acao="cb-editar" data-id="${cb.id}">✏️ Editar</button>
    </div>`);
}
function pagarCombinado(id) {
  const cb = S.combinados.find(x => x.id === id);
  const r = cb && resumoCb(cb);
  if (!r?.proxima) return;
  const rec = cb.tipo === 'receber', p = r.proxima;
  abrirModal(`${rec ? 'Recebi' : 'Paguei'} a ${p.n}ª de ${cb.parcelas}`, `<form autocomplete="off">
    <p class="apagado" style="margin-bottom:12px">${esc(cb.descricao)} · ${esc(cb.pessoa)} · parcela de ${nomeMes(p.ym)}</p>
    <div class="campo campo-valor"><label for="cb-valor">Valor (R$)</label><input id="cb-valor" name="valor" inputmode="decimal" required value="${valorCampo(cb.valorParcela)}"></div>
    <div class="dupla">
      ${campo('Data', `<input type="date" name="data" value="${hoje()}" required>`)}
      ${campo('Como', `<select name="forma">${['pix', 'dinheiro', 'debito'].map(k => `<option value="${k}">${PAGAMENTOS[k]}</option>`).join('')}</select>`)}
    </div>
    <label class="caixa-check" style="align-items:flex-start"><input type="checkbox" name="lancar" checked style="margin-top:3px">
      <span>${rec ? 'Lançar como <b>entrada</b> (soma no "Entrou" do mês)' : 'Lançar como <b>gasto</b> (soma no "Saiu" do mês)'}</span></label>
    <div class="botoes"><button class="btn primario">✓ Confirmar</button></div>
  </form>`, async (fd) => {
    const valor = lerValor(fd.get('valor'));
    if (!(valor > 0)) { aviso('Digite o valor.'); return false; }
    const data = fd.get('data') || hoje();
    let lancId = null;
    if (fd.get('lancar')) {
      lancId = novoId();
      await guardar('lancamentos', {
        id: lancId, tipo: rec ? 'receita' : 'despesa', valor, descricao: `${cb.descricao} · ${cb.pessoa} (${p.n}/${cb.parcelas})`,
        categoriaId: rec ? 'extra' : 'outros', data, pagamento: rec ? null : fd.get('forma'), cartaoId: null,
        pessoaId: pessoaPadrao()?.id, etiquetas: [], combinadoId: cb.id, criadoEm: new Date().toISOString(),
      });
    }
    await guardar('combinados', { ...cb, pagas: [...(cb.pagas || []), { n: p.n, data, valor, lancId }] });
    aviso(p.n === cb.parcelas ? 'Quitado! 🎉' : `${p.n}ª parcela ${rec ? 'recebida' : 'paga'} ✓`);
    render();
  });
}
async function desfazerCombinado(id) {
  const cb = S.combinados.find(x => x.id === id);
  const pagas = (cb?.pagas || []).slice().sort((a, b) => a.n - b.n);
  const ult = pagas.pop();
  if (!ult) return;
  if (!(await confirmar('Desfazer', `Desfazer a ${ult.n}ª parcela (${din(ult.valor)})?${ult.lancId ? ' O lançamento dela também será apagado.' : ''}`, 'Desfazer'))) return;
  if (ult.lancId && S.lancamentos.some(l => l.id === ult.lancId)) await remover('lancamentos', ult.lancId);
  await guardar('combinados', { ...cb, pagas });
  fecharModal(); render();
}

/* =========================================================
   8b. TELA PESSOAS (gastos e parcelas de cada pessoa)
   ========================================================= */
function htmlDividaPessoa(p) {
  const d = dividaDe(p.id);
  const h = hoje();
  const quitado = d.deve < 0.01;
  // Faturas de 2 meses atrás até 2 meses à frente, da mais antiga para a mais nova
  const faturas = d.faturas.filter(f => f.ym >= somaMesYM(mesDe(h), -2) && f.ym <= somaMesYM(mesDe(h), 2))
    .sort((a, b) => a.ym.localeCompare(b.ym) || a.nome.localeCompare(b.nome));
  return `<section class="bloco destaque">
    <div class="bloco-titulo"><span class="rotulo">💰 ${esc(p.nome)} te deve</span></div>
    <div class="valor ${quitado ? 'verde' : 'vermelho'}">${quitado ? (d.deve < -0.01 ? 'Pagou ' + din(-d.deve) + ' a mais' : 'Tudo pago ✓') : din(d.deve)}</div>
    <div class="nota">${quitado ? 'Não tem nada para cobrar agora.' : 'Gastos até hoje menos o que já te pagou.'}${d.futuro > 0 ? ` Parcelas que ainda vão cair: <b>${din(d.futuro)}</b>.` : ''}</div>
    <div class="grade-3" style="margin-top:14px">
      <div class="mini"><div class="rotulo">Gastou até hoje</div><div class="num vermelho">${din(d.gastou)}</div></div>
      <div class="mini"><div class="rotulo">Já te pagou</div><div class="num azul">${din(d.pagou)}</div></div>
      <div class="mini"><div class="rotulo">Ainda vai dever</div><div class="num amarelo">${din(d.futuro)}</div></div>
    </div>
    <div class="botoes"><button class="btn primario" data-acao="acerto-novo" data-id="${p.id}">✓ ${esc(p.nome)} me pagou</button></div>
  </section>
  <div class="grade grade-2" style="margin-bottom:14px">
    <section class="bloco"><div class="bloco-titulo"><span>Gastos dela por fatura</span></div>
      ${faturas.length ? `<ul class="lista">${faturas.map(f => `<li class="item" style="cursor:default"><div class="ic">${f.nome.startsWith('💳') ? '💳' : '💸'}</div>
        <div class="meio"><div class="tit">${esc(f.nome.replace('💳 ', ''))} · ${nomeMes(f.ym)}</div><div class="det">${f.itens} ${f.itens === 1 ? 'lançamento' : 'lançamentos'}</div></div>
        <div class="dir">${din(f.total)}</div></li>`).join('')}</ul>` : '<div class="vazio">Nenhum gasto dela ainda.</div>'}</section>
    <section class="bloco"><div class="bloco-titulo"><span>Pagamentos que ela fez</span><span>${d.pagamentos.length || ''}</span></div>
      ${d.pagamentos.length ? `<ul class="lista">${d.pagamentos.slice(0, 10).map(a => `<li class="item" data-acao="acerto-editar" data-id="${a.id}"><div class="ic">✅</div>
        <div class="meio"><div class="tit">${esc(a.obs || 'Pagamento')}</div><div class="det">${dataCurta(a.data)}/${a.data.slice(2, 4)} · ${PAGAMENTOS[a.forma] || ''}</div></div>
        <div class="dir azul">${din(a.valor)}</div></li>`).join('')}</ul>` : '<div class="vazio">Quando ela te pagar, toque em "me pagou".</div>'}</section>
  </div>`;
}
function formAcerto(op) {
  const a = op.id ? S.acertos.find(x => x.id === op.id) : null;
  const p = pessoaDe(a?.pessoaId || op.pessoaId);
  if (!p) return;
  const d = dividaDe(p.id);
  abrirModal(a ? 'Editar pagamento' : `${p.nome} me pagou`, `<form autocomplete="off">
    <div class="campo campo-valor"><label for="a-valor">Valor (R$)</label>
      <input id="a-valor" name="valor" inputmode="decimal" placeholder="0,00" value="${valorCampo(a?.valor || (d.deve > 0 ? d.deve : ''))}" required></div>
    ${!a && d.deve > 0 ? `<p class="apagado" style="font-size:.85rem;margin:-6px 0 12px">Já preenchi o total que ela deve (${din(d.deve)}). Se ela pagou só uma parte, troque o valor.</p>` : ''}
    <div class="dupla">
      ${campo('Data', `<input type="date" name="data" value="${a?.data || hoje()}" required>`)}
      ${campo('Como pagou', `<select name="forma">${['pix', 'dinheiro', 'debito'].map(k => `<option value="${k}" ${(a?.forma || 'pix') === k ? 'selected' : ''}>${PAGAMENTOS[k]}</option>`).join('')}</select>`)}
    </div>
    ${campo('Observação', `<input name="obs" maxlength="40" placeholder="Ex.: Fatura de janeiro" value="${esc(a?.obs || '')}">`)}
    <div class="botoes">${a ? `<button type="button" class="btn perigo" data-acao="acerto-apagar" data-id="${a.id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    const valor = lerValor(fd.get('valor'));
    if (!(valor > 0)) { aviso('Digite um valor maior que zero.'); return false; }
    await guardar('acertos', { ...(a || {}), id: a?.id || novoId(), pessoaId: p.id, valor, data: fd.get('data') || hoje(), forma: fd.get('forma'), obs: (fd.get('obs') || '').trim() });
    aviso('Pagamento registrado ✓');
    render();
  });
}
const PS = { sel: '', ym: null };
function telaPessoas() {
  if (!PS.ym) PS.ym = mesDe(hoje());
  if (PS.sel && !pessoaDe(PS.sel)) PS.sel = '';
  const ids = PS.sel ? [PS.sel] : S.pessoas.map(p => p.id);
  const doMes = S.lancamentos.filter(l => mesDe(l.data) === PS.ym && ids.includes(l.pessoaId)).sort(ordenarLanc);
  const gastos = soma(doMes.filter(ehSaida), l => l.valor);
  const entradas = soma(doMes.filter(l => l.tipo === 'receita'), l => l.valor);
  const credito = soma(doMes.filter(l => l.tipo === 'despesa' && ehCredito(l)), l => l.valor);
  const grupos = gruposParcelados().filter(g => g.faltam > 0 && ids.includes(g.primeira.pessoaId)).sort((a, b) => a.fim.localeCompare(b.fim));
  const porMes = soma(grupos, g => g.valorParcela);
  const nome = PS.sel ? pessoaDe(PS.sel).nome : 'Todas as pessoas';

  const resumoPessoas = !PS.sel && S.pessoas.length > 1 ? `<section class="bloco"><div class="bloco-titulo"><span>Quem gastou quanto · ${nomeMes(PS.ym)}</span><span>toque para abrir</span></div>
    <ul class="lista">${S.pessoas.map(p => {
      const g = soma(S.lancamentos.filter(l => l.pessoaId === p.id && mesDe(l.data) === PS.ym && ehSaida(l)), l => l.valor);
      const pm = soma(gruposParcelados().filter(x => x.faltam > 0 && x.primeira.pessoaId === p.id), x => x.valorParcela);
      const pct = gastos > 0 ? (g / gastos) * 100 : 0;
      return `<li class="item" data-acao="ps-sel" data-id="${p.id}"><div class="ic">👤</div>
        <div class="meio"><div class="tit">${esc(p.nome)}</div><div class="barra fina"><i class="bg-verde" style="width:${pct}%"></i></div>
        <div class="det">${pm > 0 ? 'Parcelas: ' + din(pm) + '/mês' : 'Sem parcelas'}</div></div>
        <div class="dir vermelho">${din(g)}<small>${Math.round(pct)}% do total</small></div></li>`;
    }).join('')}</ul></section>` : '';

  // Gastos por categoria desta pessoa
  const porCat = {};
  for (const l of doMes) if (l.tipo === 'despesa') porCat[l.categoriaId] = (porCat[l.categoriaId] || 0) + l.valor;
  const cats = Object.entries(porCat).sort((a, b) => b[1] - a[1]);
  const maior = cats.length ? cats[0][1] : 1;
  const htmlCats = cats.length ? cats.map(([id, v]) => `<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between">
      <span>${cat(id)?.icone || '📦'} ${esc(cat(id)?.nome || 'Outros')}</span><span>${din(v)}</span></div>
      <div class="barra fina"><i class="bg-verde" style="width:${(v / maior) * 100}%"></i></div></div>`).join('')
    : '<div class="vazio">Nenhum gasto neste mês.</div>';

  // Lançamentos do mês agrupados por dia
  let lista = '', dia = '';
  for (const l of doMes) {
    if (l.data !== dia) { if (dia) lista += '</ul>'; dia = l.data; lista += `<p class="dia">${nomeDia(l.data)}</p><ul class="lista">`; }
    lista += itemLanc(l);
  }
  if (dia) lista += '</ul>';

  // Quem te deve (pessoas marcadas "Me paga de volta")
  let htmlDivida = '';
  if (PS.sel && pagaDeVolta(PS.sel)) htmlDivida = htmlDividaPessoa(pessoaDe(PS.sel));
  else if (!PS.sel) {
    const devedores = S.pessoas.filter(p => p.reembolsa).map(p => ({ p, d: dividaDe(p.id) }));
    if (devedores.length) htmlDivida = `<section class="bloco"><div class="bloco-titulo"><span>💰 Quem te deve</span></div><ul class="lista">
      ${devedores.map(({ p, d }) => `<li class="item" data-acao="ps-sel" data-id="${p.id}"><div class="ic">💰</div>
        <div class="meio"><div class="tit">${esc(p.nome)}</div><div class="det">${d.futuro > 0 ? 'Parcelas que ainda vêm: ' + din(d.futuro) : 'Sem parcelas futuras'}</div></div>
        <div class="dir ${d.deve > 0 ? 'vermelho' : 'verde'}">${d.deve > 0 ? din(d.deve) : 'Tudo pago ✓'}<small>${d.deve > 0 ? 'te deve' : ''}</small></div></li>`).join('')}</ul></section>`;
  } else if (PS.sel && PS.sel !== pessoaPadrao()?.id && doMes.some(l => l.tipo === 'despesa')) {
    htmlDivida = `<div class="alerta azul"><span class="ic">💡</span><span>Essa pessoa te paga de volta o que gasta? Marque <b>Me paga de volta</b> e eu calculo quanto ela te deve.</span>
      <button class="btn pequeno" data-acao="editar-pessoa" data-id="${PS.sel}">Marcar</button></div>`;
  }

  return `
  <div class="topo"><h1>Pessoas</h1><button class="btn pequeno" data-acao="nova-pessoa">＋ Pessoa</button></div>
  <div class="chips" style="margin-bottom:12px">
    <button class="chip ${!PS.sel ? 'ativo' : ''}" data-acao="ps-sel" data-id="">👥 Todas</button>
    ${S.pessoas.map(p => `<button class="chip ${PS.sel === p.id ? 'ativo' : ''}" data-acao="ps-sel" data-id="${p.id}">👤 ${esc(p.nome)}</button>`).join('')}
  </div>
  <div class="topo" style="margin:0 0 12px">
    <div class="mes-nav"><button class="btn-icone" data-acao="ps-mes" data-n="-1" aria-label="Mês anterior">◀</button>
      <span>${nomeMes(PS.ym, true)}</span><button class="btn-icone" data-acao="ps-mes" data-n="1" aria-label="Próximo mês">▶</button></div>
    ${PS.sel ? `<button class="btn pequeno" data-acao="editar-pessoa" data-id="${PS.sel}">✏️ Editar</button>` : ''}
  </div>
  ${htmlDivida}
  <section class="bloco">
    <div class="bloco-titulo"><span>👤 ${esc(nome)}</span></div>
    <div class="grade-3">
      <div class="mini"><div class="rotulo">Gastou no mês</div><div class="num vermelho">${din(gastos)}</div></div>
      <div class="mini"><div class="rotulo">No crédito</div><div class="num roxo">${din(credito)}</div></div>
      <div class="mini"><div class="rotulo">Parcelas/mês</div><div class="num amarelo">${din(porMes)}</div></div>
    </div>
    ${entradas > 0 ? `<p class="apagado" style="font-size:.85rem;margin-top:8px">Entradas no mês: <b class="azul">${din(entradas)}</b></p>` : ''}
  </section>
  ${resumoPessoas}
  <div class="grade grade-2">
    <section class="bloco"><div class="bloco-titulo"><span>Gastos por categoria</span></div>${htmlCats}</section>
    <section class="bloco"><div class="bloco-titulo"><span>Parcelas em andamento</span><span>${grupos.length ? 'falta ' + din(soma(grupos, g => g.aPagar)) : ''}</span></div>
      ${htmlListaParcelas(grupos, !PS.sel)}</section>
  </div>
  <section class="bloco" style="margin-top:14px;padding-top:4px"><div class="bloco-titulo" style="margin-top:12px"><span>Lançamentos de ${nomeMes(PS.ym, true)}</span><span>${doMes.length}</span></div>
    ${lista || '<div class="vazio">Nenhum lançamento neste mês.</div>'}</section>`;
}

/* =========================================================
   9. TELA MAIS (e suas sub-telas)
   ========================================================= */
function telaMais(sub) {
  const subs = { sync: subSync, metas: subMetas, contas: subContas, categorias: subCategorias, pessoas: subPessoas, favoritos: subFavoritos, backup: subBackup, seguranca: subSeguranca, aparencia: subAparencia, ajuda: subAjuda };
  if (subs[sub]) return `<button class="voltar" data-acao="voltar">← Voltar</button>` + subs[sub]();
  const linha = (href, ic, tit, det) => `<a class="linha-menu" href="#mais/${href}" style="text-decoration:none"><span class="ic">${ic}</span><span class="meio"><span style="display:block">${tit}</span><span class="det">${det}</span></span><span class="seta">›</span></a>`;
  return `
  <div class="topo"><h1>Mais</h1></div>
  <section class="bloco" style="padding:4px 16px">
    ${linha('metas', '🎯', 'Metas', S.metas.length ? S.metas.length + ' meta(s)' : 'Reserva de emergência, viagem…')}
    ${linha('contas', '🧾', 'Contas fixas', S.contasFixas.length ? S.contasFixas.length + ' conta(s) por mês' : 'Aluguel, internet, luz…')}
    ${linha('categorias', '📊', 'Categorias e orçamentos', 'Quanto pode gastar em cada categoria')}
    ${linha('favoritos', '⭐', 'Lançamentos favoritos', S.favoritos.length ? S.favoritos.length + ' favorito(s)' : 'Gastos que se repetem, com 1 toque')}
  </section>
  <section class="bloco" style="padding:4px 16px">
    ${linha('sync', '🔄', 'Sincronizar aparelhos', textoStatusSync()[0])}
    ${linha('backup', '💾', 'Backup', CFG.ultimoBackup ? 'Último: ' + dataCurta(CFG.ultimoBackup) : 'Salvar cópia no Google Drive')}
    ${linha('seguranca', '🔒', 'Segurança', CFG.pinHash ? 'PIN ativado' : 'Criar PIN')}
    ${linha('aparencia', '🎨', 'Aparência', { claro: 'Tema claro', escuro: 'Tema escuro' }[CFG.tema] || 'Automático (segue o aparelho)')}
    <button class="linha-menu" data-acao="instalar"><span class="ic">📲</span><span class="meio"><span style="display:block">Instalar no celular / tablet</span><span class="det">Abrir como app, direto da tela inicial</span></span><span class="seta">›</span></button>
    ${linha('ajuda', '❓', 'Como usar', 'Explicação rápida de cada parte')}
  </section>`;
}

// ---- Aparência (tema claro / escuro) ----
function subAparencia() {
  const atual = CFG.tema || 'auto';
  const op = (id, nome, cores) => `<button class="tema-op ${atual === id ? 'ativo' : ''}" data-acao="tema" data-id="${id}">
    <div class="amostra">${cores.map(c => `<i style="background:${c}"></i>`).join('')}</div>${nome}</button>`;
  return `<div class="topo"><h1>Aparência</h1></div>
  <section class="bloco">
    <div class="bloco-titulo"><span>Tema do app</span></div>
    <div class="temas">
      ${op('claro', '☀️ Claro', ['#F6FAF3', '#DCE6D6', '#8AAE6D', '#3E5A3C'])}
      ${op('escuro', '🌙 Escuro', ['#1F2A1E', '#3E5A3C', '#8AAE6D', '#DCE6D6'])}
      ${op('auto', '📱 Automático', ['#F6FAF3', '#8AAE6D', '#3E5A3C', '#1F2A1E'])}
    </div>
    <p class="apagado" style="font-size:.85rem;margin-top:12px">No automático, o app fica claro de dia e escuro quando o celular estiver no modo escuro. Cada aparelho guarda a sua escolha.</p>
  </section>`;
}
function aplicarTema() {
  const escuroSistema = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  const tema = CFG.tema === 'claro' || CFG.tema === 'escuro' ? CFG.tema : (escuroSistema ? 'escuro' : 'claro');
  document.documentElement.dataset.tema = tema;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tema === 'escuro' ? '#111811' : '#1F2A1E');
}
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', aplicarTema);

// ---- Metas ----
function htmlMetaMini(m) {
  const pct = m.alvo > 0 ? Math.min(100, (m.guardado / m.alvo) * 100) : 0;
  return `<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between"><span>${esc(m.icone || '🎯')} ${esc(m.nome)}</span>
    <span class="apagado">${din(m.guardado)} / ${din(m.alvo)}</span></div>
    <div class="barra fina"><i class="bg-roxo" style="width:${pct}%"></i></div></div>`;
}
function previsaoMeta(m) {
  const falta = m.alvo - m.guardado;
  if (falta <= 0) return '<span class="verde">Meta alcançada! 🎉</span>';
  if (!(m.mensal > 0)) return `Faltam ${din(falta)}`;
  const meses = Math.ceil(falta / m.mensal);
  return `Faltam ${din(falta)} · guardando ${din(m.mensal)}/mês, chega lá em <b>${nomeMes(somaMesYM(mesDe(hoje()), meses), true)}</b>`;
}
function subMetas() {
  const reserva = htmlReserva();
  return `<div class="topo"><h1>Metas</h1><button class="btn pequeno" data-acao="nova-meta">＋ Meta</button></div>
  ${reserva}
  ${S.metas.length ? S.metas.map(m => {
    const pct = m.alvo > 0 ? Math.min(100, (m.guardado / m.alvo) * 100) : 0;
    return `<section class="bloco">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2>${esc(m.icone || '🎯')} ${esc(m.nome)}</h2>
        <button class="btn-icone" data-acao="editar-meta" data-id="${m.id}" aria-label="Editar">✏️</button></div>
      <div style="display:flex;justify-content:space-between;margin-top:8px"><b class="roxo">${din(m.guardado)}</b><span class="apagado">de ${din(m.alvo)} · ${Math.round(pct)}%</span></div>
      <div class="barra"><i class="bg-roxo" style="width:${pct}%"></i></div>
      <p class="apagado" style="font-size:.88rem">${previsaoMeta(m)}</p>
      <div class="botoes"><button class="btn primario" data-acao="guardar-meta" data-id="${m.id}">＋ Guardar dinheiro</button></div>
    </section>`;
  }).join('') : `<div class="bloco vazio"><span class="grande">🎯</span>Crie uma meta: reserva de emergência, viagem, moto…
    <div class="botoes"><button class="btn primario" data-acao="nova-meta">Criar meta</button></div></div>`}`;
}
function htmlReserva() {
  // Quantos meses você aguentaria sem salário: total guardado ÷ média de gastos dos últimos 3 meses
  const guardado = soma(S.metas, m => m.guardado || 0);
  const ym = mesDe(hoje());
  const ultimos = [1, 2, 3].map(i => somaMesYM(ym, -i));
  const gastos = ultimos.map(m => soma(S.lancamentos.filter(l => l.tipo === 'despesa' && mesDe(l.data) === m), l => l.valor)).filter(v => v > 0);
  if (!gastos.length || guardado <= 0) return '';
  const media = soma(gastos) / gastos.length;
  const meses = guardado / media;
  return `<div class="alerta ${meses >= 6 ? 'verde' : meses >= 3 ? '' : 'vermelho'}"><span class="ic">🛟</span>
    <span>Com o que você já guardou (${din(guardado)}), daria para viver <b>${meses.toFixed(1).replace('.', ',')} meses</b> sem salário. O ideal é 6 meses.</span></div>`;
}

// ---- Contas fixas ----
function subContas() {
  const ym = mesDe(hoje());
  const lista = contasDoMes(ym);
  const inativas = S.contasFixas.filter(c => c.ativa === false);
  return `<div class="topo"><div><h1>Contas fixas</h1><div class="sub">Entram todo mês. Toque em Pagar quando pagar.</div></div><button class="btn pequeno" data-acao="nova-conta">＋ Conta</button></div>
  ${lista.length ? `<section class="bloco"><div class="bloco-titulo"><span>${nomeMes(ym, true)}</span><span>Total ${din(soma(lista, x => x.conta.valor))}</span></div><ul class="lista">
    ${lista.map(x => {
      const st = x.status === 'paga' ? '<span class="selo verde">Paga ✓</span>' : x.status === 'atrasada' ? '<span class="selo vermelho">Atrasada</span>' : `<span class="selo ${x.dias <= 2 ? 'amarelo' : ''}">Vence ${dataCurta(x.venc)}</span>`;
      return `<li class="item" data-acao="editar-conta" data-id="${x.conta.id}"><div class="ic">${cat(x.conta.categoriaId)?.icone || '🧾'}</div>
        <div class="meio"><div class="tit">${esc(x.conta.nome)}</div><div class="det">Todo dia ${x.conta.dia} · ${st}</div></div>
        <div class="dir">${din(x.conta.valor)}${x.status !== 'paga' ? `<br><button class="btn pequeno" style="margin-top:4px" data-acao="pagar-conta" data-id="${x.conta.id}">Pagar</button>` : ''}</div></li>`;
    }).join('')}</ul></section>` : `<div class="bloco vazio"><span class="grande">🧾</span>Cadastre aluguel, internet, luz, academia…<br>O app avisa antes de vencer.
      <div class="botoes"><button class="btn primario" data-acao="nova-conta">Cadastrar conta fixa</button></div></div>`}
  ${inativas.length ? `<p class="apagado" style="font-size:.85rem">Pausadas: ${inativas.map(c => `<button class="link" data-acao="editar-conta" data-id="${c.id}">${esc(c.nome)}</button>`).join(', ')}</p>` : ''}`;
}

// ---- Categorias ----
function subCategorias() {
  const ym = mesDe(hoje());
  const gastos = gastoPorCategoria(ym);
  const desp = S.categorias.filter(c => c.tipo === 'despesa');
  const rec = S.categorias.filter(c => c.tipo === 'receita');
  const totalOrc = soma(desp, c => c.orcamento || 0);
  return `<div class="topo"><div><h1>Categorias</h1><div class="sub">Toque numa categoria para definir quanto pode gastar no mês.</div></div><button class="btn pequeno" data-acao="nova-cat">＋ Categoria</button></div>
  <section class="bloco"><div class="bloco-titulo"><span>Gastos · ${nomeMes(ym, true)}</span><span>Orçamento total ${din(totalOrc)}</span></div>
  <ul class="lista">${desp.map(c => {
    const g = gastos[c.id] || 0;
    const pct = c.orcamento > 0 ? (g / c.orcamento) * 100 : 0;
    return `<li class="item" data-acao="editar-cat" data-id="${c.id}"><div class="ic">${c.icone}</div><div class="meio"><div class="tit">${esc(c.nome)}</div>
      ${c.orcamento > 0 ? `<div class="barra fina"><i class="bg-${corPct(pct)}" style="width:${Math.min(100, pct)}%"></i></div>` : '<div class="det">Sem limite definido</div>'}</div>
      <div class="dir">${din(g)}<small>${c.orcamento > 0 ? 'de ' + din(c.orcamento) : ''}</small></div></li>`;
  }).join('')}</ul></section>
  <section class="bloco"><div class="bloco-titulo"><span>Entradas</span></div><ul class="lista">
    ${rec.map(c => `<li class="item" data-acao="editar-cat" data-id="${c.id}"><div class="ic">${c.icone}</div><div class="meio"><div class="tit">${esc(c.nome)}</div></div></li>`).join('')}</ul></section>`;
}

// ---- Pessoas ----
function subPessoas() {
  const ym = mesDe(hoje());
  return `<div class="topo"><div><h1>Pessoas</h1><div class="sub">Separe os gastos de cada pessoa (ex.: aba Mateus).</div></div><button class="btn pequeno" data-acao="nova-pessoa">＋ Pessoa</button></div>
  ${S.pessoas.map(p => {
    const ls = S.lancamentos.filter(l => l.pessoaId === p.id && mesDe(l.data) === ym);
    return `<section class="bloco">
      <div style="display:flex;justify-content:space-between;align-items:center"><h2>👤 ${esc(p.nome)} ${p.id === CFG.pessoaPadrao ? '<span class="selo verde">padrão</span>' : ''}</h2>
        <button class="btn-icone" data-acao="editar-pessoa" data-id="${p.id}" aria-label="Editar">✏️</button></div>
      <div class="grade-3" style="margin-top:12px">
        <div class="mini"><div class="rotulo">Entrou</div><div class="num azul">${din(soma(ls.filter(l => l.tipo === 'receita'), l => l.valor))}</div></div>
        <div class="mini"><div class="rotulo">Gastou</div><div class="num vermelho">${din(soma(ls.filter(ehSaida), l => l.valor))}</div></div>
        <div class="mini"><div class="rotulo">Lançamentos</div><div class="num">${ls.length}</div></div></div>
      <div class="botoes"><button class="btn pequeno" data-acao="ver-pessoa" data-id="${p.id}">Ver extrato de ${esc(p.nome)}</button></div>
    </section>`;
  }).join('')}`;
}

// ---- Favoritos ----
function subFavoritos() {
  return `<div class="topo"><div><h1>Favoritos</h1><div class="sub">Aparecem no topo do botão + para lançar com 1 toque. Para criar, marque "Salvar como favorito" ao lançar.</div></div></div>
  ${S.favoritos.length ? `<section class="bloco"><ul class="lista">${S.favoritos.map(f => `<li class="item">
    <div class="ic">${cat(f.categoriaId)?.icone || '⭐'}</div><div class="meio"><div class="tit">${esc(f.descricao)}</div><div class="det">${esc(cat(f.categoriaId)?.nome || '')}</div></div>
    <div class="dir">${din(f.valor)}</div><button class="btn-icone" data-acao="apagar-fav" data-id="${f.id}" aria-label="Apagar favorito">🗑️</button></li>`).join('')}</ul></section>`
    : '<div class="bloco vazio"><span class="grande">⭐</span>Nenhum favorito ainda.</div>'}`;
}

// ---- Backup ----
function subBackup() {
  return `<div class="topo"><h1>Backup</h1></div>
  <section class="bloco">
    <h2>☁️ Salvar uma cópia</h2>
    <p class="apagado" style="margin:8px 0">Cria um arquivo com todos os seus dados (inclusive fotos). No celular, escolha <b>Salvar no Drive</b>. Faça pelo menos 1 vez por semana.</p>
    ${CFG.ultimoBackup ? `<p style="font-size:.9rem">Último backup: <b>${dataCurta(CFG.ultimoBackup)}</b></p>` : '<p class="amarelo" style="font-size:.9rem">Você ainda não fez nenhum backup.</p>'}
    <div class="botoes"><button class="btn primario" data-acao="exportar">Fazer backup agora</button></div>
  </section>
  <section class="bloco">
    <h2>📥 Restaurar ou passar para outro aparelho</h2>
    <p class="apagado" style="margin:8px 0">Escolha um arquivo de backup. <b class="amarelo">Os dados atuais deste aparelho serão substituídos.</b></p>
    <div class="botoes"><label class="btn">Escolher arquivo de backup<input type="file" accept=".json,application/json" id="arq-backup" hidden></label></div>
  </section>
  <section class="bloco">
    <h2>📄 Relatório do mês</h2>
    <p class="apagado" style="margin:8px 0">Abre um resumo do mês para imprimir ou salvar em PDF.</p>
    <div class="botoes"><button class="btn" data-acao="relatorio">Gerar relatório</button></div>
  </section>`;
}

// ---- Sincronização ----
function subSync() {
  const [txt, cor, ic] = textoStatusSync();
  let corpo;
  if (!syncConfigurado()) {
    corpo = '<p class="apagado">A sincronização ainda não foi configurada neste app.</p>';
  } else if (!syncLogado()) {
    corpo = `<p class="apagado" style="margin-bottom:12px">Entre com a sua conta Google <b>em cada aparelho</b> (celular, tablet e PC). Depois disso, o que você lançar em um aparece nos outros sozinho.</p>
      <div class="botoes"><button class="btn primario" data-acao="entrar-google">Entrar com Google</button></div>`;
  } else {
    corpo = `<p style="margin-bottom:6px">Conectado como <b>${esc(SYNC.usuario.email || SYNC.usuario.displayName || '')}</b></p>
      <p class="apagado" style="font-size:.88rem">${SYNC.ultima ? 'Última atualização: ' + new Date(SYNC.ultima).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}</p>
      <p class="apagado" style="font-size:.88rem;margin-top:8px">Sem internet o app continua funcionando. Quando a internet voltar, ele envia e recebe tudo sozinho.</p>
      <div class="botoes"><button class="btn perigo" data-acao="sair-google">Desconectar este aparelho</button></div>`;
  }
  return `<div class="topo"><h1>Sincronizar aparelhos</h1></div>
  <section class="bloco"><div class="alerta ${cor === 'vermelho' ? 'vermelho' : cor === 'verde' ? 'verde' : cor === 'azul' ? 'azul' : ''}" style="margin:0 0 14px"><span class="ic">${ic}</span><span>${esc(txt)}</span></div>${corpo}</section>
  <section class="bloco"><h2>🔐 Privacidade</h2><p class="apagado" style="margin-top:6px">Seus dados ficam no Firebase (Google), numa área que só a sua conta Google pode ler. As fotos vão em tamanho reduzido para caber no plano grátis.</p></section>`;
}

// ---- Segurança ----
function subSeguranca() {
  return `<div class="topo"><h1>Segurança</h1></div>
  <section class="bloco">
    <h2>🔒 PIN de 4 números</h2>
    <p class="apagado" style="margin:8px 0">O app pede o PIN ao abrir e quando fica mais de 1 minuto em segundo plano.</p>
    ${CFG.pinHash ? `<p class="verde">PIN ativado ✓</p><div class="botoes"><button class="btn" data-acao="criar-pin">Trocar PIN</button><button class="btn perigo" data-acao="remover-pin">Remover PIN</button></div>`
      : '<div class="botoes"><button class="btn primario" data-acao="criar-pin">Criar PIN</button></div>'}
  </section>
  <section class="bloco">
    <h2>👤 Seus dados</h2>
    <p class="apagado" style="margin-top:8px">${syncLogado() ? 'Seus dados ficam neste aparelho e numa área da nuvem que só a sua conta Google acessa.' : 'Tudo fica guardado só neste aparelho. Nada é enviado para a internet. Por isso, faça backups ou ligue a sincronização.'}</p>
  </section>`;
}

// ---- Ajuda ----
function subAjuda() {
  const t = (ic, tit, txt) => `<section class="bloco"><h2>${ic} ${tit}</h2><p class="apagado" style="margin-top:6px">${txt}</p></section>`;
  return `<div class="topo"><h1>Como usar</h1></div>
  ${t('➕', 'Lançar', 'Toque no botão verde <b>+</b>. Digite o valor, escolha a categoria e salve. Dica: escreva "35 almoço" ou toque no 🎤 e fale "gastei 40 no mercado".')}
  ${t('💚', 'Pode gastar hoje', 'É quanto você pode gastar hoje sem faltar dinheiro até o fim do mês. Considera o que entrou, o que já saiu e as contas fixas que ainda vão vencer.')}
  ${t('💳', 'Cartões e parcelas', 'Ao lançar no cartão, o app coloca a compra na fatura certa. Compras parceladas são distribuídas nas próximas faturas e aparecem na aba Parcelas.')}
  ${t('🤝', 'Dívidas', 'Em "Me devem", cadastre o que vão te pagar em parcelas (ex.: terreno do irmão, 10x de R$ 300). Em "Eu devo", o que você deve (ex.: moto no cartão da mãe, 15x de R$ 100). Todo mês toque em Recebi ou Paguei e o app abate. Suas parcelas a pagar entram em "Contas a pagar".')}
  ${t('👥', 'Pessoas', 'Cada lançamento pode ser de uma pessoa (em "De quem", escolha ou crie uma nova). Na aba Pessoas você vê quanto cada uma gastou, por categoria, no crédito e as parcelas que faltam.')}
  ${t('🎯', 'Metas', 'Crie uma meta e toque em "Guardar dinheiro" sempre que separar um valor. O app mostra quando você chega lá.')}
  ${t('🔄', 'Sincronizar', 'Em Mais → Sincronizar aparelhos, entre com Google no celular, no tablet e no PC. O que lançar em um aparece nos outros.')}
  ${t('💾', 'Backup', 'Mesmo sincronizando, faça um backup de vez em quando e salve no Google Drive.')}`;
}

/* =========================================================
   10. JANELAS (modal) E CONFIRMAÇÕES
   ========================================================= */
function abrirModal(titulo, html, aoEnviar) {
  $('#modal-titulo').textContent = titulo;
  $('#modal-corpo').innerHTML = html;
  $('#modal').hidden = false;
  document.body.style.overflow = 'hidden';
  const f = $('#modal-corpo form');
  if (f && aoEnviar) {
    f.onsubmit = async (e) => {
      e.preventDefault();
      const r = await aoEnviar(new FormData(f), f);
      if (r !== false) fecharModal();
    };
  }
}
function fecharModal() {
  $('#modal').hidden = true;
  $('#modal-corpo').innerHTML = '';
  document.body.style.overflow = '';
  pararVoz();
  if (_resolverConfirma) { _resolverConfirma(null); _resolverConfirma = null; }
}
let _resolverConfirma = null;
// Pergunta com botões. opcoes: [{valor, texto, classe}]
function perguntar(titulo, texto, opcoes) {
  return new Promise(resolve => {
    abrirModal(titulo, `<p style="margin-bottom:6px">${texto}</p><div class="botoes" style="flex-direction:column">
      ${opcoes.map((o, i) => `<button class="btn ${o.classe || ''}" data-acao="resposta" data-i="${i}">${o.texto}</button>`).join('')}
      <button class="btn" data-acao="fechar-modal">Cancelar</button></div>`);
    _resolverConfirma = (i) => resolve(i == null ? null : opcoes[i].valor);
  });
}
const confirmar = (titulo, texto, botao = 'Confirmar', perigo = true) =>
  perguntar(titulo, texto, [{ valor: true, texto: botao, classe: perigo ? 'perigo' : 'primario' }]).then(v => v === true);

function campo(rotulo, html, ajuda) {
  return `<div class="campo"><label>${rotulo}</label>${html}${ajuda ? `<div class="ajuda">${ajuda}</div>` : ''}</div>`;
}
function opcoesCategorias(tipo, sel) {
  return S.categorias.filter(c => c.tipo === tipo).map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.icone} ${esc(c.nome)}</option>`).join('');
}
// comNovo = mostra a opção "Cadastrar cartão" (só no formulário de lançamento)
function opcoesPagamento(sel, cartaoSel, comNovo) {
  const op = (v, txt, marcado) => `<option value="${v}" ${marcado ? 'selected' : ''}>${txt}</option>`;
  const vista = ['pix', 'dinheiro', 'debito'].map(k => op(k, PAGAMENTOS[k], sel === k)).join('');
  const credito = S.cartoes.map(c => op('cartao:' + c.id, `💳 Crédito · ${esc(c.nome)} (vence dia ${c.vencimento})`, sel === 'cartao' && cartaoSel === c.id)).join('')
    + op('credito', S.cartoes.length ? '💳 Crédito (outro cartão)' : '💳 Crédito', sel === 'credito')
    + (comNovo ? op('novo-cartao', '＋ Cadastrar cartão de crédito…', false) : '');
  return `<optgroup label="À vista">${vista}</optgroup><optgroup label="Crédito">${credito}</optgroup>`
    + `<optgroup label="Outros">${op('boleto', PAGAMENTOS.boleto, sel === 'boleto')}</optgroup>`;
}
function lerPagamento(v) {
  return v && v.startsWith('cartao:') ? { pagamento: 'cartao', cartaoId: v.slice(7) } : { pagamento: v || 'pix', cartaoId: null };
}
function ehCredito(l) { return l.pagamento === 'cartao' || l.pagamento === 'credito'; }

/* =========================================================
   11. LANÇAMENTO (gasto / entrada / parcelado / foto / voz)
   ========================================================= */
let _form = null; // estado do formulário aberto

function abrirLancamento(op = {}) {
  const ed = op.id ? S.lancamentos.find(l => l.id === op.id) : null;
  const tipo = ed?.tipo || op.tipo || 'despesa';
  _form = { tipo, fotoNova: null, removerFoto: false, ed };
  const p = pessoaPadrao();
  const pagSel = ed?.pagamento || op.pagamento || CFG.ultimoPagamento || 'pix';
  const cartaoSel = ed?.cartaoId || op.cartaoId || CFG.ultimoCartao;
  const html = `<form id="f-lanc" autocomplete="off">
    <div class="segmento" ${ed ? 'hidden' : ''}>
      <button type="button" data-acao="tipo" data-tipo="despesa" class="despesa">− Gasto</button>
      <button type="button" data-acao="tipo" data-tipo="receita" class="receita">+ Entrada</button>
    </div>
    ${ed?.totalParcelas > 1 ? `<div class="alerta"><span class="ic">🧾</span><span>Parcela ${ed.parcela} de ${ed.totalParcelas}. As mudanças valem só para esta parcela.</span></div>` : ''}
    ${!ed ? `<div class="rapido"><input id="rapido" placeholder='Digite ou fale: "35 almoço"' enterkeyhint="done">
      <button type="button" class="btn-icone" data-acao="voz" id="btn-voz" aria-label="Falar o lançamento">🎤</button></div>` : ''}
    ${!ed && S.favoritos.length ? `<div class="chips" style="margin-bottom:14px">${S.favoritos.map(f =>
      `<button type="button" class="chip" data-acao="usar-fav" data-id="${f.id}">⭐ ${esc(f.descricao)} ${din(f.valor).replace(',00', '')}</button>`).join('')}</div>` : ''}
    <div class="campo campo-valor"><label for="f-valor">Valor (R$)</label>
      <input id="f-valor" name="valor" inputmode="decimal" placeholder="0,00" value="${valorCampo(ed?.valor || op.valor)}" required></div>
    ${campo('Descrição', `<input name="descricao" maxlength="60" placeholder="Ex.: Almoço, Mercado, Salário" value="${esc(ed?.descricao || op.descricao || '')}">`)}
    <div class="campo"><span class="rotulo">Categoria</span><div class="chips cat" id="chips-cat"></div>
      <input type="hidden" name="categoriaId" value="${esc(ed?.categoriaId || op.categoriaId || '')}"></div>
    <div class="dupla">
      ${campo('Data', `<input type="date" name="data" value="${ed?.data || op.data || hoje()}" required>`)}
      <div class="campo" id="campo-pag"><label>Pagou com</label><select name="pagamento">${opcoesPagamento(pagSel, cartaoSel, true)}</select></div>
    </div>
    <div class="bloco" id="novo-cartao" hidden style="background:var(--bloco2)">
      <p style="margin-bottom:10px;font-weight:600">💳 Novo cartão de crédito</p>
      ${campo('Nome do cartão', '<input name="ncNome" maxlength="25" placeholder="Ex.: Nubank, Inter">')}
      <div class="dupla">
        ${campo('Fecha dia', `<select name="ncFech">${Array.from({ length: 31 }, (_, i) => `<option ${i === 0 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>`)}
        ${campo('Vence dia', `<select name="ncVenc">${Array.from({ length: 31 }, (_, i) => `<option ${i === 9 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>`)}
      </div>
      ${campo('Limite (R$)', '<input name="ncLimite" inputmode="decimal" placeholder="Opcional">')}
    </div>
    ${!ed ? `<div class="dupla" id="area-parc">
      ${campo('Parcelas', `<select name="parcelas">${Array.from({ length: 24 }, (_, i) => `<option value="${i + 1}">${i === 0 ? 'À vista' : (i + 1) + 'x'}</option>`).join('')}</select>`)}
      <div class="campo" id="campo-modo" hidden><label>O valor digitado é</label><select name="modoValor"><option value="total">Total da compra</option><option value="parcela">De cada parcela</option></select></div>
    </div><p class="ajuda apagado" id="resumo-parc" style="margin:-6px 0 12px;font-size:.85rem"></p>` : ''}
    <div class="bloco" id="area-venc" style="background:var(--bloco2);padding:12px 14px;margin-bottom:14px;box-shadow:none">
      <div class="rotulo" style="font-size:.84rem;color:var(--texto2);font-weight:500;margin-bottom:8px">📅 Vencimento</div>
      <p id="venc-cartao" style="font-size:.92rem" hidden></p>
      <div id="area-apagar">
        <div class="segmento" style="margin-bottom:0">
          <button type="button" data-acao="status-pag" data-v="" class="${ed?.pendente ? '' : 'ativo'}">✓ Já paguei</button>
          <button type="button" data-acao="status-pag" data-v="1" class="${ed?.pendente ? 'ativo' : ''}">⏳ A pagar</button>
        </div>
        <input type="hidden" name="aPagar" value="${ed?.pendente ? '1' : ''}">
        <div class="campo" id="campo-venc" style="margin:10px 0 0" ${ed?.pendente ? '' : 'hidden'}><label>Vence em</label><input type="date" name="venc" value="${ed?.pendente ? ed.data : hoje()}"></div>
      </div>
      ${!ed && !op.contaFixaId ? `<div id="area-repetir" style="margin-top:12px">
        <label class="caixa-check"><input type="checkbox" name="repetir"> 🔁 <span><b>Repetir todo mês</b> (cobrança fixa)</span></label>
        <div class="campo" id="campo-dia-rep" style="margin:10px 0 0" hidden><label>Vence todo dia</label>
          <select name="diaRep">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${i + 1 === partes(hoje()).d ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>
          <div class="ajuda">Vira uma conta fixa: aparece todo mês em "Próximas contas" para você marcar Pagar.</div></div>
      </div>` : ''}
    </div>
    <div class="campo"><label for="f-pessoa">De quem</label>
      <input id="f-pessoa" name="pessoaNome" maxlength="20" placeholder="Digite o nome (ex.: Amor)" autocomplete="off" enterkeyhint="done"
        value="${esc(pessoaDe(ed?.pessoaId || p?.id)?.nome || '')}">
      <div class="chips" id="chips-pessoa" style="margin-top:8px">${S.pessoas.map(x =>
        `<button type="button" class="chip" data-acao="escolher-pessoa" data-nome="${esc(x.nome)}">👤 ${esc(x.nome)}</button>`).join('')}</div>
      <div class="ajuda" id="pessoa-nova" hidden>✨ Pessoa nova: vou criar ao salvar.</div></div>
    ${campo('Etiquetas', `<input name="etiquetas" placeholder="#viagem #presente" value="${esc((ed?.etiquetas || []).map(t => '#' + t).join(' '))}">`)}
    <div class="campo"><span class="rotulo">Foto da compra (nota, comprovante…)</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <label class="btn pequeno">📷 ${ed?.fotoId ? 'Trocar foto' : 'Adicionar foto'}<input type="file" accept="image/*" id="f-foto" hidden></label>
        <button type="button" class="btn pequeno" id="btn-rem-foto" data-acao="remover-foto" ${ed?.fotoId ? '' : 'hidden'}>Remover foto</button>
      </div>
      <img id="foto-previa" class="foto-previa" alt="Foto da compra" hidden data-acao="ampliar-foto"></div>
    ${!ed ? `<label class="caixa-check" style="margin-bottom:6px"><input type="checkbox" name="favorito"> ⭐ Salvar como favorito (lançar com 1 toque)</label>` : ''}
    <input type="hidden" name="contaFixaId" value="${esc(op.contaFixaId || '')}">
    <div class="botoes">
      ${ed ? `<button type="button" class="btn perigo" data-acao="apagar-lanc" data-id="${ed.id}">Apagar</button>` : ''}
      <button type="submit" class="btn primario">Salvar</button>
    </div>
  </form>`;
  abrirModal(ed ? 'Editar lançamento' : (op.contaFixaId ? 'Pagar conta' : 'Novo lançamento'), html, salvarLancamento);
  aplicarTipo(tipo);
  const f = $('#f-lanc');
  f.parcelas?.addEventListener('change', atualizarParcelas);
  f.modoValor?.addEventListener('change', atualizarParcelas);
  f.valor.addEventListener('input', atualizarParcelas);
  f.pagamento.addEventListener('change', () => {
    const novo = f.pagamento.value === 'novo-cartao';
    $('#novo-cartao').hidden = !novo;
    if (novo) setTimeout(() => f.ncNome.focus(), 50);
    atualizarParcelas();
  });
  f.pessoaNome.addEventListener('input', atualizarPessoa);
  f.pessoaNome.addEventListener('focus', () => f.pessoaNome.select()); // toque e digite: troca o nome de uma vez
  f.pessoaNome.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); f.pessoaNome.blur(); } });
  atualizarPessoa();
  $('#rapido')?.addEventListener('change', (e) => interpretar(e.target.value));
  $('#rapido')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); interpretar(e.target.value); } });
  f.data.addEventListener('change', atualizarParcelas);
  f.repetir?.addEventListener('change', () => {
    // dia sugerido: o do vencimento (se a pagar) ou o da data
    const base = f.aPagar.value ? f.venc.value : f.data.value;
    if (base) f.diaRep.value = String(partes(base).d);
    atualizarAPagar();
  });
  f.venc.addEventListener('change', atualizarAPagar);
  atualizarAPagar();
  $('#f-foto').addEventListener('change', escolherFoto);
  if (ed?.fotoId) mostrarFotoSalva(ed.fotoId);
  if (!ed && !op.valor) setTimeout(() => f.valor.focus(), 250);
}

function aplicarTipo(tipo) {
  _form.tipo = tipo;
  document.querySelectorAll('#f-lanc .segmento button[data-tipo]').forEach(b => b.classList.toggle('ativo', b.dataset.tipo === tipo));
  const f = $('#f-lanc');
  const catAtual = f.categoriaId.value;
  if (!cat(catAtual) || cat(catAtual).tipo !== tipo) f.categoriaId.value = '';
  $('#chips-cat').innerHTML = S.categorias.filter(c => c.tipo === tipo).map(c =>
    `<button type="button" class="chip ${c.id === f.categoriaId.value ? 'ativo' : ''}" data-acao="escolher-cat" data-id="${c.id}">${c.icone} ${esc(c.nome)}</button>`).join('');
  $('#campo-pag').hidden = tipo === 'receita';
  $('#novo-cartao').hidden = tipo === 'receita' || f.pagamento.value !== 'novo-cartao';
  if ($('#area-parc')) $('#area-parc').hidden = tipo === 'receita';
  atualizarParcelas();
}
function escolherCategoria(id) {
  $('#f-lanc').categoriaId.value = id;
  document.querySelectorAll('#chips-cat .chip').forEach(b => b.classList.toggle('ativo', b.dataset.id === id));
}
// "De quem": marca o atalho da pessoa digitada e avisa quando é uma pessoa nova
const pessoaPorNome = (nome) => S.pessoas.find(x => semAcento(x.nome).trim() === semAcento(nome).trim());
function atualizarPessoa() {
  const f = $('#f-lanc');
  if (!f?.pessoaNome) return;
  const nome = f.pessoaNome.value.trim();
  document.querySelectorAll('#chips-pessoa .chip').forEach(b => b.classList.toggle('ativo', semAcento(b.dataset.nome) === semAcento(nome)));
  $('#pessoa-nova').hidden = !nome || !!pessoaPorNome(nome);
}
// "Ainda não paguei" só para gasto à vista que não é no cartão (o cartão já tem a fatura)
function podeAPagar(f) {
  const pag = f.pagamento.value;
  return _form.tipo === 'despesa' && !pag.startsWith('cartao:') && pag !== 'credito' && pag !== 'novo-cartao'
    && (!f.parcelas || Number(f.parcelas.value) <= 1) && !(_form.ed?.totalParcelas > 1);
}
// Bloco "📅 Vencimento" do lançamento
function atualizarAPagar() {
  const f = $('#f-lanc');
  if (!f || !f.aPagar) return;
  const despesa = _form.tipo === 'despesa';
  $('#area-venc').hidden = !despesa;
  if (!despesa) return;
  const pode = podeAPagar(f);
  $('#area-apagar').hidden = !pode;
  $('#campo-venc').hidden = !(pode && f.aPagar.value);
  const info = $('#venc-cartao'), txt = textoVencimento(f);
  info.hidden = !txt;
  info.innerHTML = txt;
  const rep = $('#area-repetir');
  if (rep) {
    const n = f.parcelas ? Number(f.parcelas.value) : 1;
    rep.hidden = n > 1; // compra parcelada não repete
    $('#campo-dia-rep').hidden = !(n <= 1 && f.repetir.checked);
  }
}
// Quando vence: no cartão é a fatura; parcelado fora do cartão vence no mesmo dia de cada mês
function textoVencimento(f) {
  const pag = f.pagamento.value, data = f.data.value || hoje();
  const n = f.parcelas ? Number(f.parcelas.value) : 1;
  const dd = (iso) => dataCurta(iso) + '/' + iso.slice(2, 4);
  if (pag.startsWith('cartao:')) {
    const c = cartaoDe(pag.slice(7));
    if (!c) return '';
    const pri = faturaDaCompra(c, data), v1 = vencimentoDe(c, pri);
    if (n > 1) return `💳 <b>${esc(c.nome)}</b> · 1ª parcela vence <b>${dd(v1)}</b> e a última <b>${dd(vencimentoDe(c, somaMesYM(pri, n - 1)))}</b>`;
    return `💳 Cai na fatura de <b>${nomeMes(pri)}</b> do ${esc(c.nome)} · vence <b>${dd(v1)}</b>`;
  }
  if (pag === 'novo-cartao') return '💳 Vence no dia que você escolher no cartão novo, aqui em cima.';
  if (pag === 'credito') return '💳 Cadastre o cartão ("＋ Cadastrar cartão de crédito" em Pagou com) para eu mostrar quando a fatura vence.';
  if (n > 1) return `🧾 ${n} parcelas · a 1ª vence <b>${dd(data)}</b> e a última <b>${dd(somaMeses(data, n - 1))}</b> (mesmo dia de cada mês)`;
  return '';
}
function atualizarParcelas() {
  atualizarAPagar();
  const f = $('#f-lanc');
  if (!f || !f.parcelas) return;
  const n = Number(f.parcelas.value);
  $('#campo-modo').hidden = n <= 1;
  const v = lerValor(f.valor.value);
  const res = $('#resumo-parc');
  if (n <= 1 || !(v > 0) || _form.tipo === 'receita') { res.textContent = ''; return; }
  const parcela = f.modoValor.value === 'total' ? v / n : v;
  const total = f.modoValor.value === 'total' ? v : v * n;
  const { pagamento, cartaoId } = lerPagamento(f.pagamento.value);
  let quando = '';
  if (pagamento === 'cartao' && cartaoDe(cartaoId)) {
    const c = cartaoDe(cartaoId);
    const pri = faturaDaCompra(c, f.data.value || hoje());
    quando = ` · 1ª na fatura de ${nomeMes(pri)}, última em ${nomeMes(somaMesYM(pri, n - 1))}`;
  }
  res.textContent = `${n}x de ${din(parcela)} = ${din(total)}${quando}`;
}

// Entende frases como "35 almoço", "gastei 40,50 no mercado", "recebi 2800 de salário"
function interpretar(texto) {
  if (!texto || !texto.trim()) return;
  const f = $('#f-lanc');
  const t = semAcento(texto);
  const num = texto.match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (num) f.valor.value = valorCampo(lerValor(num[1]));
  if (/\b(recebi|ganhei|salario|entrou|recebimento)\b/.test(t)) aplicarTipo('receita');
  let resto = texto.replace(num ? num[0] : '', ' ').replace(/r\$/gi, ' ')
    .replace(/(^|\s)(gastei|paguei|comprei|recebi|ganhei|reais|real|de|do|da|no|na|em|com|um|uma|o|a|pra|para)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  // Pessoa e cartão pelo nome: "100 mercado amor nubank"
  const tem = (nome) => { const n = semAcento(nome).trim(); return n && new RegExp('(^|[^a-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[^a-z0-9]|$)').test(t); };
  const tirar = (nome) => { const ws = semAcento(nome).split(/\s+/); resto = resto.split(' ').filter(w => !ws.includes(semAcento(w))).join(' '); };
  const pes = S.pessoas.slice().sort((a, b) => b.nome.length - a.nome.length).find(p => tem(p.nome));
  if (pes) { f.pessoaNome.value = pes.nome; atualizarPessoa(); tirar(pes.nome); }
  if (_form.tipo === 'despesa') {
    const car = S.cartoes.slice().sort((a, b) => b.nome.length - a.nome.length).find(c => tem(c.nome));
    if (car) { f.pagamento.value = 'cartao:' + car.id; tirar(car.nome); }
    else if (/\b(credito|cartao)\b/.test(t)) f.pagamento.value = S.cartoes.length === 1 ? 'cartao:' + S.cartoes[0].id : 'credito';
    else if (/\bpix\b/.test(t)) f.pagamento.value = 'pix';
    else if (/\bdinheiro\b/.test(t)) f.pagamento.value = 'dinheiro';
    else if (/\bdebito\b/.test(t)) f.pagamento.value = 'debito';
    tirar('credito cartao pix dinheiro debito no na');
    $('#novo-cartao').hidden = f.pagamento.value !== 'novo-cartao';
  }
  if (resto) f.descricao.value = resto.charAt(0).toUpperCase() + resto.slice(1);
  // categoria: pelo nome ou por palavras conhecidas
  const tipo = _form.tipo;
  let achou = S.categorias.find(c => c.tipo === tipo && t.includes(semAcento(c.nome)));
  if (!achou) {
    for (const [id, palavras] of Object.entries(PALAVRAS)) {
      if (cat(id)?.tipo === tipo && palavras.some(p => new RegExp('\\b' + p + '\\b').test(t))) { achou = cat(id); break; }
    }
  }
  if (achou) escolherCategoria(achou.id);
  atualizarParcelas();
}

// ---- Voz ----
let _voz = null;
function falar() {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) { aviso('Este navegador não reconhece voz. Use o Chrome.'); return; }
  if (_voz) { pararVoz(); return; }
  _voz = new Rec();
  _voz.lang = 'pt-BR';
  _voz.interimResults = false;
  _voz.maxAlternatives = 1;
  $('#btn-voz')?.classList.add('gravando');
  _voz.onresult = (e) => {
    const texto = e.results[0][0].transcript;
    const r = $('#rapido');
    if (r) r.value = texto;
    interpretar(texto);
  };
  _voz.onerror = (e) => { if (e.error === 'not-allowed') aviso('Permita o uso do microfone.'); else if (e.error !== 'aborted') aviso('Não entendi. Tente de novo.'); };
  _voz.onend = () => { $('#btn-voz')?.classList.remove('gravando'); _voz = null; };
  _voz.start();
  aviso('Pode falar… ex.: "gastei 40 no mercado"');
}
function pararVoz() { if (_voz) { try { _voz.abort(); } catch (e) { /* nada */ } _voz = null; } }

// ---- Fotos ----
async function comprimirFoto(arquivo) {
  const url = URL.createObjectURL(arquivo);
  const img = new Image();
  await new Promise((ok, erro) => { img.onload = ok; img.onerror = erro; img.src = url; });
  const max = 1280;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.72));
}
async function escolherFoto(e) {
  const arq = e.target.files[0];
  if (!arq) return;
  try {
    _form.fotoPromessa = comprimirFoto(arq);
    _form.fotoNova = await _form.fotoPromessa;
    _form.removerFoto = false;
    const prev = $('#foto-previa');
    prev.src = URL.createObjectURL(_form.fotoNova);
    prev.hidden = false;
    $('#btn-rem-foto').hidden = false;
  } catch (err) { aviso('Não consegui abrir essa foto.'); }
}
async function mostrarFotoSalva(fotoId) {
  const f = await DB.pegar('fotos', fotoId);
  const prev = $('#foto-previa');
  if (f && prev) { prev.src = URL.createObjectURL(f.blob); prev.hidden = false; }
}

async function salvarLancamento(fd) {
  const valor = lerValor(fd.get('valor'));
  if (!(valor > 0)) { aviso('Digite um valor maior que zero.'); $('#f-valor').focus(); return false; }
  const tipo = _form.tipo;
  const categoriaId = fd.get('categoriaId') || (tipo === 'receita' ? 'extra' : 'outros');
  const descricao = (fd.get('descricao') || '').trim() || cat(categoriaId)?.nome || 'Lançamento';
  let data = fd.get('data') || hoje();
  // Cartão novo ou pessoa nova cadastrados direto no lançamento
  let pagRaw = fd.get('pagamento');
  const nomeCartao = (fd.get('ncNome') || '').trim();
  const nomePessoa = String(fd.get('pessoaNome') || '').trim().replace(/\s+/g, ' ');
  if (tipo !== 'receita' && pagRaw === 'novo-cartao' && !nomeCartao) { aviso('Digite o nome do cartão.'); $('#f-lanc').ncNome.focus(); return false; }
  if (tipo !== 'receita' && pagRaw === 'novo-cartao') {
    const novo = { id: novoId(), nome: nomeCartao, limite: lerValor(fd.get('ncLimite')) || 0, fechamento: Number(fd.get('ncFech')), vencimento: Number(fd.get('ncVenc')), cor: 'roxo' };
    await guardar('cartoes', novo);
    pagRaw = 'cartao:' + novo.id;
  }
  // De quem: em branco = você; nome que não existe = cria a pessoa
  let pessoaId = pessoaPadrao()?.id;
  if (nomePessoa) {
    const existe = pessoaPorNome(nomePessoa);
    if (existe) pessoaId = existe.id;
    else {
      const nova = { id: novoId(), nome: nomePessoa.charAt(0).toUpperCase() + nomePessoa.slice(1) };
      await guardar('pessoas', nova);
      pessoaId = nova.id;
    }
  }
  const { pagamento, cartaoId } = tipo === 'receita' ? { pagamento: null, cartaoId: null } : lerPagamento(pagRaw);
  const etiquetas = String(fd.get('etiquetas') || '').split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean);
  const cartao = pagamento === 'cartao' ? cartaoDe(cartaoId) : null;

  // Foto (espera terminar de preparar, se a pessoa salvou muito rápido)
  if (_form.fotoPromessa) { try { _form.fotoNova = await _form.fotoPromessa; } catch (e) { /* foto inválida */ } }
  let fotoId = _form.ed?.fotoId || null;
  if (_form.removerFoto && fotoId) { await apagarFotoSeSobrar(fotoId, _form.ed.id); fotoId = null; }
  if (_form.fotoNova) {
    if (fotoId) await apagarFotoSeSobrar(fotoId, _form.ed?.id);
    fotoId = novoId();
    await salvarFoto(fotoId, _form.fotoNova);
  }

  if (tipo !== 'receita') { CFG.ultimoPagamento = pagamento; CFG.ultimoCartao = cartaoId; salvarCFG(); }
  // A pagar: fica pendente com a data do vencimento
  const fl = $('#f-lanc');
  const pendente = !!(fd.get('aPagar') && podeAPagar(fl));
  if (pendente) data = fd.get('venc') || data;
  // Repetir todo mês: vira conta fixa. Se ainda não pagou, só cria a conta (ela aparece pendente no mês).
  let contaFixaNova = null;
  if (!_form.ed && fd.get('repetir') && tipo === 'despesa' && Number(fd.get('parcelas') || 1) === 1) {
    contaFixaNova = {
      id: novoId(), nome: descricao, valor, dia: Number(fd.get('diaRep')) || partes(data).d, categoriaId,
      pagamento, cartaoId, ativa: true, inicio: mesDe(data),
    };
    await guardar('contasFixas', contaFixaNova);
    if (pendente) {
      aviso(`Conta fixa criada ✓ Vence todo dia ${contaFixaNova.dia}`);
      render();
      return;
    }
  }

  if (_form.ed) {
    const l = { ..._form.ed, valor, categoriaId, descricao, data, pagamento, cartaoId, etiquetas, pessoaId, fotoId, pendente };
    l.faturaMes = cartao ? faturaDaCompra(cartao, data) : null;
    await guardar('lancamentos', l);
    aviso('Alterações salvas ✓');
  } else {
    const n = tipo === 'receita' ? 1 : Math.max(1, Number(fd.get('parcelas') || 1));
    const modo = fd.get('modoValor') || 'total';
    const centavos = Math.round(valor * 100);
    const totalCent = modo === 'parcela' ? centavos * n : centavos;
    const base = Math.floor(totalCent / n);
    const sobra = totalCent - base * n;
    const grupoId = n > 1 ? novoId() : null;
    const faturaBase = cartao ? faturaDaCompra(cartao, data) : null;
    const agora = new Date().toISOString();
    for (let i = 0; i < n; i++) {
      await guardar('lancamentos', {
        id: novoId(), tipo, valor: (base + (i === 0 ? sobra : 0)) / 100, descricao, categoriaId,
        data: somaMeses(data, i), pagamento, cartaoId, faturaMes: faturaBase ? somaMesYM(faturaBase, i) : null,
        pessoaId, etiquetas, fotoId, grupoId, parcela: i + 1, totalParcelas: n, pendente: pendente && n === 1,
        contaFixaId: i === 0 ? (contaFixaNova?.id || fd.get('contaFixaId') || null) : null,
        criadoEm: new Date(Date.parse(agora) + i).toISOString(),
      });
    }
    if (fd.get('favorito')) {
      await guardar('favoritos', { id: novoId(), tipo, descricao, valor, categoriaId, pagamento, cartaoId });
    }
    aviso(n > 1 ? `Parcelado em ${n}x ✓` : tipo === 'receita' ? 'Entrada lançada ✓' : pendente ? 'Lançado como A PAGAR ⏳' : contaFixaNova ? `Pago ✓ e vai repetir todo dia ${contaFixaNova.dia}` : 'Gasto lançado ✓');
  }
  render();
}

async function apagarFotoSeSobrar(fotoId, ignorarId) {
  const usada = S.lancamentos.some(l => l.fotoId === fotoId && l.id !== ignorarId);
  if (!usada) { await DB.apagar('fotos', fotoId); syncApagar('fotos', fotoId); }
}

async function apagarLancamento(id) {
  const l = S.lancamentos.find(x => x.id === id);
  if (!l) return;
  let alvo = [l];
  if (l.grupoId) {
    const r = await perguntar('Apagar parcelamento', `"${esc(l.descricao)}" foi parcelado em ${l.totalParcelas}x. O que deseja apagar?`, [
      { valor: 'uma', texto: `Só a parcela ${l.parcela}`, classe: 'perigo' },
      { valor: 'todas', texto: `Todas as ${l.totalParcelas} parcelas`, classe: 'perigo' },
    ]);
    if (!r) return;
    if (r === 'todas') alvo = S.lancamentos.filter(x => x.grupoId === l.grupoId);
  } else if (!(await confirmar('Apagar lançamento', `Apagar "${esc(l.descricao)}" de ${din(l.valor)}?`, 'Apagar'))) return;
  for (const x of alvo) {
    if (x.tipo === 'guardado' && metaDe(x.metaId)) {
      const m = metaDe(x.metaId);
      await guardar('metas', { ...m, guardado: Math.max(0, Math.round((m.guardado - x.valor) * 100) / 100) });
    }
    await remover('lancamentos', x.id);
    if (x.fotoId) await apagarFotoSeSobrar(x.fotoId, x.id);
  }
  fecharModal();
  aviso('Apagado');
  render();
}

/* =========================================================
   12. CADASTROS (cartão, conta fixa, meta, categoria, pessoa)
   ========================================================= */
function formCartao(id) {
  const c = cartaoDe(id) || { nome: '', limite: 0, fechamento: 1, vencimento: 10, cor: 'roxo' };
  const dias = (sel) => Array.from({ length: 31 }, (_, i) => `<option ${i + 1 === sel ? 'selected' : ''}>${i + 1}</option>`).join('');
  abrirModal(id ? 'Editar cartão' : 'Novo cartão', `<form>
    ${campo('Nome do cartão', `<input name="nome" required maxlength="25" placeholder="Ex.: Nubank, Inter" value="${esc(c.nome)}">`)}
    ${campo('Limite total (R$)', `<input name="limite" inputmode="decimal" placeholder="Ex.: 1.500,00" value="${valorCampo(c.limite)}">`)}
    <div class="dupla">
      ${campo('Dia que a fatura fecha', `<select name="fechamento">${dias(c.fechamento)}</select>`)}
      ${campo('Dia do vencimento', `<select name="vencimento">${dias(c.vencimento)}</select>`)}
    </div>
    <p class="ajuda apagado" style="margin:-6px 0 12px;font-size:.82rem">Veja esses dias no app do seu banco. Compras depois do fechamento vão para a fatura seguinte.</p>
    ${campo('Cor', `<select name="cor">${Object.keys(CORES_CARTAO).map(k => `<option value="${k}" ${c.cor === k ? 'selected' : ''}>${NOMES_COR[k]}</option>`).join('')}</select>`)}
    <div class="botoes">${id ? `<button type="button" class="btn perigo" data-acao="apagar-cartao" data-id="${id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    const novo = {
      ...(cartaoDe(id) || {}), // mantém as faturas já marcadas como pagas
      id: id || novoId(), nome: fd.get('nome').trim(), limite: lerValor(fd.get('limite')) || 0,
      fechamento: Number(fd.get('fechamento')), vencimento: Number(fd.get('vencimento')), cor: fd.get('cor'),
    };
    await guardar('cartoes', novo);
    // Recalcula a fatura das compras deste cartão se os dias mudaram
    if (id) {
      for (const l of S.lancamentos.filter(x => x.cartaoId === id && x.pagamento === 'cartao')) {
        const primeira = l.grupoId ? S.lancamentos.find(x => x.grupoId === l.grupoId && x.parcela === 1) : l;
        const fm = somaMesYM(faturaDaCompra(novo, primeira.data), (l.parcela || 1) - 1);
        if (fm !== l.faturaMes) await guardar('lancamentos', { ...l, faturaMes: fm });
      }
    }
    CT.sel = novo.id;
    aviso('Cartão salvo ✓');
    render();
  });
}
async function apagarCartao(id) {
  const c = cartaoDe(id);
  const usos = S.lancamentos.filter(l => l.cartaoId === id).length;
  if (!(await confirmar('Apagar cartão', `Apagar o cartão "${esc(c.nome)}"? ${usos ? `As ${usos} compras dele continuam no extrato.` : ''}`, 'Apagar'))) return;
  await remover('cartoes', id);
  CT.sel = null;
  fecharModal();
  render();
}

function formConta(id) {
  const c = S.contasFixas.find(x => x.id === id) || { nome: '', valor: 0, dia: 10, categoriaId: 'contas', pagamento: 'pix', ativa: true };
  abrirModal(id ? 'Editar conta fixa' : 'Nova conta fixa', `<form>
    ${campo('Nome', `<input name="nome" required maxlength="30" placeholder="Ex.: Internet, Aluguel" value="${esc(c.nome)}">`)}
    <div class="dupla">
      ${campo('Valor (R$)', `<input name="valor" inputmode="decimal" required placeholder="0,00" value="${valorCampo(c.valor)}">`, 'Se varia, coloque a média.')}
      ${campo('Vence todo dia', `<select name="dia">${Array.from({ length: 31 }, (_, i) => `<option ${i + 1 === c.dia ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>`)}
    </div>
    <div class="dupla">
      ${campo('Categoria', `<select name="categoriaId">${opcoesCategorias('despesa', c.categoriaId)}</select>`)}
      ${campo('Paga com', `<select name="pagamento">${opcoesPagamento(c.pagamento, c.cartaoId)}</select>`)}
    </div>
    ${id ? `<label class="caixa-check" style="margin-bottom:6px"><input type="checkbox" name="ativa" ${c.ativa !== false ? 'checked' : ''}> Conta ativa (desmarque para pausar)</label>` : ''}
    <div class="botoes">${id ? `<button type="button" class="btn perigo" data-acao="apagar-conta" data-id="${id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    const valor = lerValor(fd.get('valor'));
    if (!(valor > 0)) { aviso('Digite o valor da conta.'); return false; }
    await guardar('contasFixas', {
      ...(S.contasFixas.find(x => x.id === id) || {}), // mantém o mês de início
      id: id || novoId(), nome: fd.get('nome').trim(), valor, dia: Number(fd.get('dia')), categoriaId: fd.get('categoriaId'),
      ...lerPagamento(fd.get('pagamento')), ativa: id ? !!fd.get('ativa') : true,
    });
    aviso('Conta salva ✓');
    render();
  });
}
function pagarConta(id) {
  const c = S.contasFixas.find(x => x.id === id);
  if (!c) return;
  abrirLancamento({
    tipo: 'despesa', valor: c.valor, descricao: c.nome, categoriaId: c.categoriaId, contaFixaId: c.id,
    pagamento: c.pagamento, cartaoId: c.cartaoId, data: hoje(),
  });
}

function formMeta(id) {
  const m = metaDe(id) || { nome: '', icone: '🎯', alvo: 0, guardado: 0, mensal: 0 };
  abrirModal(id ? 'Editar meta' : 'Nova meta', `<form>
    <div class="dupla" style="grid-template-columns:80px 1fr">
      ${campo('Ícone', `<input name="icone" maxlength="4" value="${esc(m.icone)}" style="text-align:center;font-size:1.3rem">`)}
      ${campo('Nome da meta', `<input name="nome" required maxlength="30" placeholder="Ex.: Reserva de emergência" value="${esc(m.nome)}">`)}
    </div>
    <div class="dupla">
      ${campo('Quanto quer juntar (R$)', `<input name="alvo" inputmode="decimal" required placeholder="0,00" value="${valorCampo(m.alvo)}">`)}
      ${campo('Já tem guardado (R$)', `<input name="guardado" inputmode="decimal" placeholder="0,00" value="${valorCampo(m.guardado)}">`)}
    </div>
    ${campo('Quanto pretende guardar por mês (R$)', `<input name="mensal" inputmode="decimal" placeholder="Opcional" value="${valorCampo(m.mensal)}">`, 'Usado para prever quando você chega lá.')}
    <div class="botoes">${id ? `<button type="button" class="btn perigo" data-acao="apagar-meta" data-id="${id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    const alvo = lerValor(fd.get('alvo'));
    if (!(alvo > 0)) { aviso('Digite quanto quer juntar.'); return false; }
    await guardar('metas', {
      id: id || novoId(), nome: fd.get('nome').trim(), icone: fd.get('icone') || '🎯', alvo,
      guardado: lerValor(fd.get('guardado')) || 0, mensal: lerValor(fd.get('mensal')) || 0,
    });
    aviso('Meta salva ✓');
    render();
  });
}
function guardarNaMeta(id) {
  const m = metaDe(id);
  abrirModal('Guardar dinheiro', `<form>
    <p class="apagado" style="margin-bottom:12px">${esc(m.icone)} ${esc(m.nome)} · já tem ${din(m.guardado)} de ${din(m.alvo)}</p>
    <div class="campo campo-valor"><label>Quanto você separou (R$)</label><input name="valor" inputmode="decimal" required placeholder="0,00" value="${valorCampo(m.mensal)}"></div>
    <p class="apagado" style="font-size:.85rem;margin-bottom:6px">Esse valor sai do "Pode gastar" deste mês.</p>
    <div class="botoes"><button class="btn primario">Guardar</button></div></form>`, async (fd) => {
    const v = lerValor(fd.get('valor'));
    if (!(v > 0)) { aviso('Digite um valor.'); return false; }
    await guardar('metas', { ...m, guardado: Math.round((m.guardado + v) * 100) / 100 });
    await guardar('lancamentos', {
      id: novoId(), tipo: 'guardado', valor: v, descricao: 'Meta: ' + m.nome, categoriaId: null, metaId: m.id,
      data: hoje(), pessoaId: pessoaPadrao()?.id, etiquetas: [], criadoEm: new Date().toISOString(),
    });
    aviso(m.guardado + v >= m.alvo ? 'Meta alcançada! 🎉' : 'Guardado ✓');
    render();
  });
}

function formCategoria(id) {
  const c = cat(id) || { nome: '', icone: '📦', tipo: 'despesa', orcamento: 0 };
  abrirModal(id ? 'Editar categoria' : 'Nova categoria', `<form>
    <div class="dupla" style="grid-template-columns:80px 1fr">
      ${campo('Ícone', `<input name="icone" maxlength="4" value="${esc(c.icone)}" style="text-align:center;font-size:1.3rem">`)}
      ${campo('Nome', `<input name="nome" required maxlength="25" value="${esc(c.nome)}">`)}
    </div>
    ${!id ? campo('Tipo', `<select name="tipo"><option value="despesa">Gasto</option><option value="receita">Entrada</option></select>`) : ''}
    ${c.tipo === 'despesa' ? campo('Limite por mês (R$)', `<input name="orcamento" inputmode="decimal" placeholder="Sem limite" value="${valorCampo(c.orcamento)}">`, 'O app avisa quando chegar a 80% e quando passar.') : ''}
    <div class="botoes">${id && !['outros', 'extra'].includes(id) ? `<button type="button" class="btn perigo" data-acao="apagar-cat" data-id="${id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    await guardar('categorias', {
      id: id || novoId(), nome: fd.get('nome').trim(), icone: fd.get('icone') || '📦', tipo: id ? c.tipo : fd.get('tipo'),
      orcamento: lerValor(fd.get('orcamento')) || 0,
    });
    aviso('Categoria salva ✓');
    render();
  });
}
async function apagarCategoria(id) {
  const c = cat(id);
  const destino = c.tipo === 'receita' ? 'extra' : 'outros';
  const usos = S.lancamentos.filter(l => l.categoriaId === id);
  if (!(await confirmar('Apagar categoria', `Apagar "${esc(c.nome)}"? ${usos.length ? `Os ${usos.length} lançamentos dela vão para "${esc(cat(destino).nome)}".` : ''}`, 'Apagar'))) return;
  for (const l of usos) await guardar('lancamentos', { ...l, categoriaId: destino });
  await remover('categorias', id);
  fecharModal();
  render();
}

function formPessoa(id) {
  const p = pessoaDe(id) || { nome: '' };
  abrirModal(id ? 'Editar pessoa' : 'Nova pessoa', `<form>
    ${campo('Nome', `<input name="nome" required maxlength="20" placeholder="Ex.: Mateus" value="${esc(p.nome)}">`)}
    <label class="caixa-check" style="margin-bottom:12px"><input type="checkbox" name="padrao" ${id && id === CFG.pessoaPadrao ? 'checked' : ''}> Pessoa padrão nos lançamentos</label>
    <label class="caixa-check" style="align-items:flex-start"><input type="checkbox" name="reembolsa" ${p.reembolsa ? 'checked' : ''} style="margin-top:3px">
      <span>💰 <b>Me paga de volta</b><br><span class="apagado" style="font-size:.85rem">Tudo que for lançado no nome dela vira dívida com você e não entra nos seus gastos. Parcelas contam aos poucos, cada uma na sua data.</span></span></label>
    <div class="botoes">${id && S.pessoas.length > 1 ? `<button type="button" class="btn perigo" data-acao="apagar-pessoa" data-id="${id}">Apagar</button>` : ''}<button class="btn primario">Salvar</button></div>
  </form>`, async (fd) => {
    const novo = { ...(pessoaDe(id) || {}), id: id || novoId(), nome: fd.get('nome').trim(), reembolsa: !!fd.get('reembolsa') };
    if (novo.reembolsa && fd.get('padrao')) { aviso('A pessoa padrão é você: ela não pode "pagar de volta".'); return false; }
    await guardar('pessoas', novo);
    if (fd.get('padrao')) { CFG.pessoaPadrao = novo.id; salvarCFG(); }
    aviso('Salvo ✓');
    render();
  });
}
async function apagarPessoa(id) {
  const p = pessoaDe(id);
  const outra = S.pessoas.find(x => x.id !== id);
  const usos = S.lancamentos.filter(l => l.pessoaId === id);
  if (!(await confirmar('Apagar pessoa', `Apagar "${esc(p.nome)}"? ${usos.length ? `Os ${usos.length} lançamentos passam para ${esc(outra.nome)}.` : ''}`, 'Apagar'))) return;
  for (const l of usos) await guardar('lancamentos', { ...l, pessoaId: outra.id });
  await remover('pessoas', id);
  if (CFG.pessoaPadrao === id) { CFG.pessoaPadrao = outra.id; salvarCFG(); }
  fecharModal();
  render();
}

/* =========================================================
   13. BACKUP, RELATÓRIO, PIN E INSTALAÇÃO
   ========================================================= */
const blobParaTexto = (b) => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
async function exportar() {
  aviso('Preparando backup…');
  const dados = { app: 'minhas-financas', versao: 1, criadoEm: new Date().toISOString(), config: { ...CFG, pinHash: undefined } };
  for (const loja of Object.keys(S)) dados[loja] = S[loja];
  const fotos = await DB.todos('fotos');
  dados.fotos = [];
  for (const f of fotos) dados.fotos.push({ id: f.id, dados: await blobParaTexto(f.blob) });
  const nome = `financas-backup-${hoje()}.json`;
  const arquivo = new File([JSON.stringify(dados)], nome, { type: 'application/json' });
  let ok = false;
  if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
    try { await navigator.share({ files: [arquivo], title: 'Backup Minhas Finanças' }); ok = true; } catch (e) { if (e.name === 'AbortError') return; }
  }
  if (!ok) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(arquivo);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  CFG.ultimoBackup = hoje();
  salvarCFG();
  aviso('Backup criado ✓');
  render();
}
async function importar(arq) {
  let dados;
  try { dados = JSON.parse(await arq.text()); } catch (e) { aviso('Arquivo inválido.'); return; }
  if (dados.app !== 'minhas-financas' || !Array.isArray(dados.lancamentos)) { aviso('Esse arquivo não é um backup do app.'); return; }
  if (!(await confirmar('Restaurar backup', `Backup de ${dados.criadoEm ? dataCurta(dados.criadoEm.slice(0, 10)) + '/' + dados.criadoEm.slice(0, 4) : '?'} com ${dados.lancamentos.length} lançamentos. Os dados atuais deste aparelho serão substituídos. Continuar?`, 'Restaurar'))) return;
  for (const loja of Object.keys(S)) {
    await DB.limpar(loja);
    for (const o of dados[loja] || []) await DB.salvar(loja, o);
  }
  await DB.limpar('fotos');
  for (const f of dados.fotos || []) {
    const blob = await (await fetch(f.dados)).blob();
    await DB.salvar('fotos', { id: f.id, blob });
  }
  const pin = CFG.pinHash;
  CFG = { ...(dados.config || {}), pinHash: pin, ultimoBackup: hoje() };
  salvarCFG();
  await carregar();
  await syncSubstituirTudo();
  aviso('Backup restaurado ✓');
  location.hash = '#inicio';
  render();
}

function relatorio() {
  const ym = mesDe(hoje());
  const ls = S.lancamentos.filter(l => mesDe(l.data) === ym).sort((a, b) => a.data.localeCompare(b.data));
  const ent = soma(ls.filter(l => l.tipo === 'receita'), l => l.valor);
  const sai = soma(ls.filter(ehSaida), l => l.valor);
  const g = gastoPorCategoria(ym);
  const linhasCat = S.categorias.filter(c => g[c.id]).sort((a, b) => g[b.id] - g[a.id])
    .map(c => `<tr><td>${c.icone} ${esc(c.nome)}</td><td>${din(g[c.id])}</td><td>${c.orcamento ? din(c.orcamento) : '—'}</td></tr>`).join('');
  const linhas = ls.map(l => `<tr><td>${dataCurta(l.data)}</td><td>${esc(l.descricao)}${l.totalParcelas > 1 ? ` (${l.parcela}/${l.totalParcelas})` : ''}</td><td>${esc(cat(l.categoriaId)?.nome || 'Meta')}</td><td>${esc(pessoaDe(l.pessoaId)?.nome || '')}</td><td style="text-align:right">${l.tipo === 'receita' ? '+' : '−'} ${din(l.valor)}</td></tr>`).join('');
  const w = window.open('', '_blank');
  if (!w) { aviso('Permita abrir nova janela para gerar o relatório.'); return; }
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório ${nomeMes(ym, true)}</title>
  <style>body{font-family:system-ui,sans-serif;margin:24px;color:#1F2A1E;background:#F6FAF3}h1{margin:0 0 4px;color:#3E5A3C}h2{color:#3E5A3C}table{width:100%;border-collapse:collapse;margin:12px 0 24px;font-size:14px}th{background:#DCE6D6}td,th{border-bottom:1px solid #DCE6D6;padding:6px 8px;text-align:left}.r{display:flex;gap:24px;margin:16px 0}.r div{background:#FFFFFF;border:1px solid #DCE6D6;padding:12px 16px;border-radius:12px}button{padding:10px 18px;font-size:15px;margin-bottom:16px;background:#3E5A3C;color:#F6FAF3;border:0;border-radius:10px}@media print{button{display:none}}</style></head><body>
  <button onclick="print()">Imprimir / Salvar em PDF</button>
  <h1>Relatório — ${nomeMes(ym, true)}</h1><p>Gerado em ${dataCurta(hoje())}</p>
  <div class="r"><div>Entradas<br><b>${din(ent)}</b></div><div>Saídas<br><b>${din(sai)}</b></div><div>Saldo<br><b>${din(ent - sai)}</b></div></div>
  <h2>Por categoria</h2><table><tr><th>Categoria</th><th>Gasto</th><th>Limite</th></tr>${linhasCat}</table>
  <h2>Lançamentos</h2><table><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th>Pessoa</th><th style="text-align:right">Valor</th></tr>${linhas}</table>
  </body></html>`);
  w.document.close();
}

// ---- PIN ----
async function hashPin(pin) {
  const texto = 'minhas-financas:' + pin;
  if (window.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0; for (const ch of texto) h = (h * 31 + ch.charCodeAt(0)) | 0; return 'x' + h;
}
function criarPin() {
  abrirModal('Criar PIN', `<form>
    ${campo('Novo PIN (4 números)', '<input name="p1" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" required autocomplete="off">')}
    ${campo('Repita o PIN', '<input name="p2" type="password" inputmode="numeric" pattern="\\d{4}" maxlength="4" required autocomplete="off">')}
    <p class="apagado" style="font-size:.85rem">Se esquecer o PIN, só dá para entrar restaurando um backup em outro navegador. Anote em lugar seguro.</p>
    <div class="botoes"><button class="btn primario">Salvar PIN</button></div></form>`, async (fd) => {
    const p1 = fd.get('p1'), p2 = fd.get('p2');
    if (!/^\d{4}$/.test(p1)) { aviso('O PIN precisa ter 4 números.'); return false; }
    if (p1 !== p2) { aviso('Os PINs não são iguais.'); return false; }
    CFG.pinHash = await hashPin(p1);
    salvarCFG();
    aviso('PIN ativado ✓');
    render();
  });
}
let _pinDigitado = '';
function mostrarBloqueio() {
  if (!CFG.pinHash) return;
  _pinDigitado = '';
  atualizarPontos();
  $('#pin-erro').textContent = '';
  $('#bloqueio').hidden = false;
}
function atualizarPontos() {
  document.querySelectorAll('#pin-pontos i').forEach((el, i) => el.classList.toggle('cheio', i < _pinDigitado.length));
}
async function teclaPin(t) {
  if (t === 'apagar') _pinDigitado = _pinDigitado.slice(0, -1);
  else if (_pinDigitado.length < 4) _pinDigitado += t;
  atualizarPontos();
  if (_pinDigitado.length === 4) {
    if (await hashPin(_pinDigitado) === CFG.pinHash) { $('#bloqueio').hidden = true; _pinDigitado = ''; }
    else { $('#pin-erro').textContent = 'PIN errado. Tente de novo.'; _pinDigitado = ''; setTimeout(atualizarPontos, 200); if (navigator.vibrate) navigator.vibrate(150); }
  }
}
function montarTeclado() {
  const teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'apagar'];
  $('#pin-teclado').innerHTML = teclas.map(t => t === '' ? '<button class="vazio-tecla" tabindex="-1"></button>'
    : `<button type="button" data-tecla="${t}" aria-label="${t === 'apagar' ? 'Apagar' : t}">${t === 'apagar' ? '⌫' : t}</button>`).join('');
  $('#pin-teclado').addEventListener('click', (e) => { const b = e.target.closest('[data-tecla]'); if (b) teclaPin(b.dataset.tecla); });
  document.addEventListener('keydown', (e) => {
    if ($('#bloqueio').hidden) return;
    if (/^\d$/.test(e.key)) teclaPin(e.key);
    else if (e.key === 'Backspace') teclaPin('apagar');
  });
}
let _saiuEm = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) _saiuEm = Date.now();
  else if (CFG.pinHash && _saiuEm && Date.now() - _saiuEm > 60000) mostrarBloqueio();
});

// ---- Instalação ----
let _pedidoInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); _pedidoInstalar = e; });
window.addEventListener('appinstalled', () => { CFG.instalado = true; salvarCFG(); aviso('App instalado ✓'); render(); });
async function instalar() {
  if (_pedidoInstalar) {
    _pedidoInstalar.prompt();
    const r = await _pedidoInstalar.userChoice;
    if (r.outcome === 'accepted') { CFG.instalado = true; salvarCFG(); }
    _pedidoInstalar = null;
    render();
    return;
  }
  abrirModal('Instalar o app', `
    <section class="bloco" style="background:var(--bloco2)"><h3>🤖 Android (Chrome)</h3>
      <p class="apagado" style="margin-top:6px">Toque nos <b>3 pontinhos ⋮</b> no canto de cima → <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</p></section>
    <section class="bloco" style="background:var(--bloco2)"><h3>🍎 iPhone / iPad (Safari)</h3>
      <p class="apagado" style="margin-top:6px">Toque em <b>Compartilhar ⬆️</b> → <b>Adicionar à Tela de Início</b>.</p></section>
    <section class="bloco" style="background:var(--bloco2)"><h3>💻 Computador (Chrome/Edge)</h3>
      <p class="apagado" style="margin-top:6px">Clique no ícone de instalar na barra de endereço.</p></section>
    <div class="botoes"><button class="btn primario" data-acao="ja-instalei">Já instalei</button></div>`);
}

/* =========================================================
   14. AÇÕES (cliques)
   ========================================================= */
const ACOES = {
  'novo': () => abrirLancamento(),
  'fechar-modal': () => fecharModal(),
  'resposta': (el) => { const r = _resolverConfirma; _resolverConfirma = null; fecharModal(); if (r) r(Number(el.dataset.i)); },
  'tipo': (el) => aplicarTipo(el.dataset.tipo),
  'escolher-cat': (el) => escolherCategoria(el.dataset.id),
  'voz': () => falar(),
  'usar-fav': (el) => {
    const f = S.favoritos.find(x => x.id === el.dataset.id);
    if (!f) return;
    const form = $('#f-lanc');
    aplicarTipo(f.tipo || 'despesa');
    form.valor.value = valorCampo(f.valor);
    form.descricao.value = f.descricao;
    escolherCategoria(f.categoriaId);
    if (f.tipo !== 'receita') form.pagamento.value = f.pagamento === 'cartao' ? 'cartao:' + f.cartaoId : f.pagamento;
    atualizarParcelas();
    aviso('Confira e toque em Salvar');
  },
  'remover-foto': () => {
    _form.fotoNova = null; _form.fotoPromessa = null; _form.removerFoto = true;
    $('#foto-previa').hidden = true; $('#btn-rem-foto').hidden = true;
  },
  'ampliar-foto': (el) => { if (el.src) window.open(el.src, '_blank'); },
  'editar-lanc': (el) => {
    const l = S.lancamentos.find(x => x.id === el.dataset.id);
    if (!l) return;
    if (l.tipo === 'guardado') apagarLancamento(l.id);
    else abrirLancamento({ id: l.id });
  },
  'apagar-lanc': (el) => apagarLancamento(el.dataset.id),
  'explicar': () => {
    const c = calcHoje();
    abrirModal('Como é calculado', `
      <p style="margin-bottom:12px">É quanto você pode gastar hoje sem faltar dinheiro até o fim do mês.</p>
      <section class="bloco" style="background:var(--bloco2)">
        <div style="display:flex;justify-content:space-between"><span>Entrou no mês</span><b class="azul">${din(c.entradas)}</b></div>
        <div style="display:flex;justify-content:space-between"><span>Contas fixas, parcelas e metas</span><b class="amarelo">− ${din(c.compromissos)}</b></div>
        <div style="display:flex;justify-content:space-between"><span>Outros gastos antes de hoje</span><b class="vermelho">− ${din(c.gastoAntes)}</b></div>
        <hr style="border:0;border-top:1px solid var(--linha)">
        <div style="display:flex;justify-content:space-between"><span>Dividido por ${c.dias} dia(s) restantes</span><b>${din(c.porDia)}/dia</b></div>
        <div style="display:flex;justify-content:space-between"><span>Gasto hoje</span><b class="vermelho">− ${din(c.gastoHoje)}</b></div>
        <hr style="border:0;border-top:1px solid var(--linha)">
        <div style="display:flex;justify-content:space-between"><span>Pode gastar hoje</span><b class="verde">${din(c.hojeV)}</b></div>
      </section>
      <p class="apagado" style="font-size:.88rem">Contas fixas (mesmo as que ainda vão vencer), parcelas de compras antigas e o que você guardou em metas ficam separados do mês inteiro e não pesam só no dia em que você paga. Compras no cartão contam no mês da compra (cada parcela no seu mês).${S.pessoas.some(p => p.reembolsa) ? ` Gastos de quem te paga de volta (${S.pessoas.filter(p => p.reembolsa).map(p => esc(p.nome)).join(', ')}) não entram aqui: eles aparecem como dívida na aba Pessoas.` : ''}</p>`);
  },
  'pagar-conta': (el) => pagarConta(el.dataset.id),
  'ver-cartao': (el) => { CT.sel = el.dataset.id; CT.aba = 'faturas'; CT.fatura = null; location.hash = '#cartoes'; },
  'passo': (el) => {
    const a = el.dataset.alvo;
    if (a === 'receita') abrirLancamento({ tipo: 'receita' });
    else if (a === 'instalar') instalar();
    else if (a.startsWith('go:')) location.hash = a.slice(3);
  },
  'ocultar-passos': () => { CFG.ocultarPassos = true; salvarCFG(); render(); },
  'travar': () => mostrarBloqueio(),
  'ex-mes': (el) => { EX.ym = somaMesYM(EX.ym, Number(el.dataset.n)); render(); },
  'ct-aba': (el) => { CT.aba = el.dataset.aba; render(); },
  'ct-sel': (el) => { CT.sel = el.dataset.id; CT.fatura = null; render(); },
  'ct-fatura': (el) => { CT.fatura = el.dataset.ym; render(); },
  'parc-filtro': (el) => { CT.filtroParc = el.dataset.id; render(); },
  'novo-cartao': () => formCartao(),
  'editar-cartao': (el) => formCartao(el.dataset.id),
  'apagar-cartao': (el) => apagarCartao(el.dataset.id),
  'nova-conta': () => formConta(),
  'editar-conta': (el, ev) => { if (ev.target.closest('[data-acao="pagar-conta"]')) return; formConta(el.dataset.id); },
  'apagar-conta': async (el) => {
    const c = S.contasFixas.find(x => x.id === el.dataset.id);
    if (await confirmar('Apagar conta fixa', `Apagar "${esc(c.nome)}"? Os pagamentos já lançados continuam no extrato.`, 'Apagar')) { await remover('contasFixas', c.id); render(); }
  },
  'nova-meta': () => formMeta(),
  'editar-meta': (el) => formMeta(el.dataset.id),
  'guardar-meta': (el) => guardarNaMeta(el.dataset.id),
  'apagar-meta': async (el) => {
    const m = metaDe(el.dataset.id);
    if (await confirmar('Apagar meta', `Apagar a meta "${esc(m.nome)}"? Os valores guardados continuam no extrato.`, 'Apagar')) { await remover('metas', m.id); render(); }
  },
  'nova-cat': () => formCategoria(),
  'editar-cat': (el) => formCategoria(el.dataset.id),
  'apagar-cat': (el) => apagarCategoria(el.dataset.id),
  'nova-pessoa': () => formPessoa(),
  'editar-pessoa': (el) => formPessoa(el.dataset.id),
  'apagar-pessoa': (el) => apagarPessoa(el.dataset.id),
  'tema': (el) => { CFG.tema = el.dataset.id; salvarCFG(); aplicarTema(); render(); },
  'fatura-pago': (el) => formPagarFatura(el.dataset.id, el.dataset.ym),
  'fatura-desfazer': async (el) => {
    const c = cartaoDe(el.dataset.id), ym = el.dataset.ym;
    if (!(await confirmar('Desfazer pagamento', `Desmarcar o pagamento da fatura ${esc(c.nome)} de ${nomeMes(ym)}?`, 'Desfazer'))) return;
    const pagas = { ...(c.pagas || {}) };
    delete pagas[ym];
    await guardar('cartoes', { ...c, pagas });
    fecharModal(); render();
  },
  'status-pag': (el) => {
    const f = $('#f-lanc');
    f.aPagar.value = el.dataset.v;
    el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('ativo', b === el));
    atualizarAPagar();
    if (el.dataset.v && f.repetir?.checked) f.diaRep.value = String(partes(f.venc.value || hoje()).d);
  },
  'escolher-pessoa': (el) => { const f = $('#f-lanc'); f.pessoaNome.value = el.dataset.nome; atualizarPessoa(); },
  'marcar-pago': async (el) => {
    const l = S.lancamentos.find(x => x.id === el.dataset.id);
    if (!l) return;
    if (!(await confirmar('Marcar como PAGO', `<b>${esc(l.descricao)}</b> · ${din(l.valor)}<br><span class="apagado">Conta como gasto de hoje (${dataCurta(hoje())}).</span>`, '✓ PAGO', false))) return;
    await guardar('lancamentos', { ...l, pendente: false, vencimento: l.data, data: hoje() });
    fecharModal();
    aviso('PAGO ✓');
    render();
  },
  'dv-aba': (el) => { DV.aba = el.dataset.id; render(); },
  'cb-novo': (el) => formCombinado({ tipo: el.dataset.tipo }),
  'cb-editar': (el) => formCombinado({ id: el.dataset.id }),
  'cb-ver': (el) => verCombinado(el.dataset.id),
  'cb-pagar': (el) => pagarCombinado(el.dataset.id),
  'cb-desfazer': (el) => desfazerCombinado(el.dataset.id),
  'cb-apagar': async (el) => {
    const cb = S.combinados.find(x => x.id === el.dataset.id);
    if (!(await confirmar('Apagar', `Apagar "${esc(cb.descricao)} · ${esc(cb.pessoa)}"? Os lançamentos das parcelas já pagas continuam no extrato.`, 'Apagar'))) return;
    await remover('combinados', cb.id);
    fecharModal(); render();
  },
  'acerto-novo': (el) => formAcerto({ pessoaId: el.dataset.id }),
  'acerto-editar': (el) => formAcerto({ id: el.dataset.id }),
  'acerto-apagar': async (el) => {
    if (!(await confirmar('Apagar pagamento', 'Apagar este pagamento? O valor volta para a dívida.', 'Apagar'))) return;
    await remover('acertos', el.dataset.id);
    fecharModal(); render();
  },
  'ver-divida': (el) => { PS.sel = el.dataset.id; PS.ym = null; location.hash = '#pessoas'; render(); },
  'ps-sel': (el) => { PS.sel = el.dataset.id; render(); },
  'ps-mes': (el) => { PS.ym = somaMesYM(PS.ym, Number(el.dataset.n)); render(); },
  'ver-pessoa': (el) => { EX.pessoa = el.dataset.id; EX.ym = mesDe(hoje()); location.hash = '#extrato'; },
  'apagar-fav': async (el) => { await remover('favoritos', el.dataset.id); aviso('Favorito apagado'); render(); },
  'exportar': () => exportar(),
  'relatorio': () => relatorio(),
  'criar-pin': () => criarPin(),
  'remover-pin': async () => { if (await confirmar('Remover PIN', 'O app vai abrir sem pedir PIN.', 'Remover')) { delete CFG.pinHash; salvarCFG(); render(); } },
  'instalar': () => instalar(),
  'entrar-google': () => entrarGoogle(),
  'sair-google': async () => { if (await confirmar('Desconectar', 'Este aparelho para de sincronizar. Os dados continuam aqui.', 'Desconectar')) sairGoogle(); },
  'ja-instalei': () => { CFG.instalado = true; salvarCFG(); fecharModal(); render(); },
  'voltar': () => { location.hash = '#mais'; },
};
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-acao]');
  if (!el) {
    if (ev.target.id === 'modal') fecharModal();
    return;
  }
  const fn = ACOES[el.dataset.acao];
  if (fn) { ev.preventDefault(); fn(el, ev); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) fecharModal(); });
// Filtros do extrato
document.addEventListener('change', (e) => {
  const f = e.target.dataset?.filtro;
  if (f) { EX[f] = e.target.value; $('#ex-res').innerHTML = htmlExtratoResultado(); }
  if (e.target.id === 'arq-backup' && e.target.files[0]) importar(e.target.files[0]);
});
let _buscaTempo;
document.addEventListener('input', (e) => {
  if (e.target.id === 'ex-busca') {
    clearTimeout(_buscaTempo);
    _buscaTempo = setTimeout(() => { EX.busca = e.target.value; $('#ex-res').innerHTML = htmlExtratoResultado(); }, 200);
  }
});

/* =========================================================
   15. INÍCIO DO APP
   ========================================================= */
async function carregar() {
  for (const loja of Object.keys(S)) S[loja] = await DB.todos(loja);
  S.categorias.sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999));
}
async function criarPadroes() {
  if (!S.categorias.length) {
    for (const [i, [id, icone, nome, tipo]] of CATEGORIAS_PADRAO.entries()) await guardar('categorias', { id, icone, nome, tipo, orcamento: 0, ordem: i }, true);
  }
  if (!S.pessoas.length) {
    const p = { id: 'eu', nome: 'Mateus' };
    await guardar('pessoas', p, true);
    CFG.pessoaPadrao = p.id;
    salvarCFG();
  }
}
async function iniciar() {
  aplicarTema();
  montarTeclado();
  mostrarBloqueio();
  try {
    await abrirDB();
    await carregar();
    await criarPadroes();
  } catch (e) {
    $('#tela').innerHTML = `<div class="bloco vazio"><span class="grande">⚠️</span>Não consegui abrir o armazenamento do navegador.<br>Se estiver em aba anônima, abra numa aba normal.</div>`;
    return;
  }
  render();
  iniciarSync();
  // Atalho "Novo gasto" (segurar o ícone do app)
  if (new URLSearchParams(location.search).get('novo')) {
    history.replaceState(null, '', location.pathname + location.hash);
    abrirLancamento();
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* sem modo offline */ });
  }
  // Atualiza a tela à meia-noite / ao voltar para o app
  document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#modal').hidden) render(); });
}
iniciar();
