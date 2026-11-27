/**
 * Provas rápidas – DFCom/UFF  (versão para projeto Apps Script SEPARADO)
 * Recebe as respostas da página https://dfcom-uff.netlify.app/prova/
 * e alimenta o painel do professor.
 *
 * Como este projeto NÃO está vinculado à planilha, ele a abre pelo ID
 * (ID_PLANILHA abaixo). Menus da planilha (onOpen) não funcionam em projeto
 * separado, por isso as rotinas de preparação são executadas pelo editor:
 *   1. testarConexao()      – confere se o script enxerga a planilha e as abas
 *   2. prepararPlanilha()   – cria/completa as abas e cabeçalhos
 *   3. definirChave()       – grava a chave do painel (edite CHAVE_NOVA antes)
 *   4. recalcularNotas()    – após mudar um gabarito
 *
 * Abas da planilha:
 *   Alunos     – Matrícula | Nome
 *   Provas     – Prova | Código | Questões | Alternativas | Gabarito | Duração (min) | Mostrar nota | Início | Fim
 *   Respostas  – Data/hora | Prova | Matrícula | Nome | Respostas | Acertos | Nota | Saídas da página | Tempo fora (s)
 *   Eventos    – Data/hora | Prova | Matrícula | Evento | Detalhe
 *   Questoes   – Prova | Nº | Enunciado | A | B | … | J   (opcional, ver CAB)
 */

// >>> Cole aqui o ID da planilha "Provas Rápidas — DFCom":
// é o trecho da URL entre /d/ e /edit, ex.: https://docs.google.com/spreadsheets/d/ESTE_TRECHO/edit
var ID_PLANILHA = 'COLE_O_ID_AQUI';

var ABA_ALUNOS = 'Alunos', ABA_PROVAS = 'Provas', ABA_RESP = 'Respostas', ABA_EVT = 'Eventos', ABA_QUEST = 'Questoes';
var CAB = {
  Alunos: ['Matrícula', 'Nome'],
  // Embaralhar: Sim = cada aluno recebe as questões (e alternativas) em ordem própria;
  //             só tem efeito em provas com enunciados na aba Questoes.
  // Uma por vez: Sim = a página mostra uma questão de cada vez, com Anterior/Próxima.
  Provas: ['Prova', 'Código', 'Questões', 'Alternativas', 'Gabarito', 'Duração (min)', 'Mostrar nota', 'Início', 'Fim', 'Embaralhar', 'Uma por vez'],
  Respostas: ['Data/hora', 'Prova', 'Matrícula', 'Nome', 'Respostas', 'Acertos', 'Nota', 'Saídas da página', 'Tempo fora (s)'],
  Eventos: ['Data/hora', 'Prova', 'Matrícula', 'Evento', 'Detalhe'],
  // Opcional: enunciados e alternativas exibidos na página do aluno. Se uma prova
  // não tiver linhas aqui, a página funciona como cartão-resposta (só as letras).
  Questoes: ['Prova', 'Nº', 'Enunciado', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
};
var TOLERANCIA_S = 60;   // envios aceitos até 1 min depois do fim (rede lenta)
var LETRAS = 'ABCDEFGHIJ';

/* ---------------- acesso à planilha ---------------- */

var planilhaCache_ = null;
function ss_() {
  if (!planilhaCache_) {
    if (!ID_PLANILHA || ID_PLANILHA === 'COLE_O_ID_AQUI') throw new Error('ID_PLANILHA não foi preenchido no Codigo.gs.');
    planilhaCache_ = SpreadsheetApp.openById(ID_PLANILHA);
  }
  return planilhaCache_;
}
function aba_(nome) {
  var sh = ss_().getSheetByName(nome);
  if (!sh) throw new Error('Aba "' + nome + '" não existe. Rode prepararPlanilha().');
  return sh;
}

/* ---------------- rotinas executadas pelo editor ---------------- */

function testarConexao() {
  var ss = ss_();
  Logger.log('Planilha: ' + ss.getName() + '  (' + ss.getUrl() + ')');
  Object.keys(CAB).forEach(function (nome) {
    var sh = ss.getSheetByName(nome);
    Logger.log(nome + ': ' + (sh ? sh.getLastRow() + ' linha(s)' : 'NÃO ENCONTRADA'));
  });
  var k = PropertiesService.getScriptProperties().getProperty('CHAVE_PROFESSOR');
  Logger.log('Chave do painel: ' + (k ? 'definida' : 'NÃO definida — rode definirChave()'));
  Logger.log('Provas cadastradas: ' + JSON.stringify(lerProvas_().map(function (p) { return p.id + '/' + p.codigo + ' ' + situacao_(p).estado; })));
}

function prepararPlanilha() {
  var ss = ss_();
  Object.keys(CAB).forEach(function (nome) {
    var sh = ss.getSheetByName(nome) || ss.insertSheet(nome);
    if (sh.getLastRow() === 0) {
      sh.appendRow(CAB[nome]);
      sh.getRange(1, 1, 1, CAB[nome].length).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else {
      // aba já existe: completa cabeçalhos que faltam (colunas novas em versões posteriores)
      var atual = sh.getRange(1, 1, 1, CAB[nome].length).getValues()[0];
      for (var c = 0; c < CAB[nome].length; c++) {
        if (!String(atual[c] == null ? '' : atual[c]).trim()) {
          sh.getRange(1, c + 1).setValue(CAB[nome][c]).setFontWeight('bold');
        }
      }
    }
  });
  ss.getSheetByName(ABA_ALUNOS).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA_RESP).getRange('C:C').setNumberFormat('@');
  ss.getSheetByName(ABA_EVT).getRange('C:C').setNumberFormat('@');
  var p = ss.getSheetByName(ABA_PROVAS);
  p.getRange('B:B').setNumberFormat('@');
  p.getRange('E:E').setNumberFormat('@');
  if (p.getLastRow() === 1) p.appendRow(['TESTE', 'ABC123', 5, 5, 'ABCDE', 5, 'Sim', '', '', 'Não', 'Não']);
  Logger.log('Planilha preparada.');
}

// Edite o valor abaixo, rode definirChave() e depois apague o valor daqui.
var CHAVE_NOVA = '';
function definirChave() {
  var k = String(CHAVE_NOVA || '').trim();
  if (!k) throw new Error('Preencha CHAVE_NOVA antes de rodar definirChave().');
  PropertiesService.getScriptProperties().setProperty('CHAVE_PROFESSOR', k);
  Logger.log('Chave gravada. Agora apague o valor de CHAVE_NOVA no código.');
}

function recalcularNotas() {
  var provas = {};
  lerProvas_().forEach(function (p) { provas[p.id] = p; });
  var sh = aba_(ABA_RESP);
  if (sh.getLastRow() < 2) return;
  var rg = sh.getRange(2, 5, sh.getLastRow() - 1, 3), v = rg.getValues(), ids = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < v.length; i++) {
    var p = provas[String(ids[i][0])];
    if (p) { var c = corrigir_(String(v[i][0]), p.gabarito, p.questoes); v[i][1] = c.acertos; v[i][2] = c.nota; }
  }
  rg.setValues(v);
}

/* ---------------- entrada web ---------------- */

function doGet() {
  try {
    var ss = ss_();
    return saida_({ ok: true, servico: 'Provas DFCom', planilha: ss.getName(),
                    abas: Object.keys(CAB).map(function (n) { return n + ':' + (ss.getSheetByName(n) ? 'ok' : 'FALTA'); }) });
  } catch (x) {
    return saida_({ ok: false, servico: 'Provas DFCom', erro: x.message });
  }
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return saida_({ ok: false, erro: 'Requisição inválida.' }); }
  try {
    switch (req.acao) {
      case 'entrar':   return saida_(entrar_(req));
      case 'enviar':   return saida_(comTrava_(function () { return enviar_(req); }));
      case 'saida':    return saida_(registrarEvento_(req));
      case 'painel':   return saida_(painel_(req));
      case 'abrir':    return saida_(comTrava_(function () { return abrirFechar_(req, true); }));
      case 'encerrar': return saida_(comTrava_(function () { return abrirFechar_(req, false); }));
      default:         return saida_({ ok: false, erro: 'Ação desconhecida.' });
    }
  } catch (x) {
    return saida_({ ok: false, erro: 'Erro no servidor: ' + x.message });
  }
}

/* ---------------- ações dos alunos ---------------- */

function entrar_(req) {
  var prova = provaPorCodigo_(req.codigo);
  if (!prova) return { ok: false, erro: 'Código de prova inválido.' };
  var st = situacao_(prova);
  if (st.estado !== 'aberta') return { ok: false, erro: st.estado === 'fechada' ? 'Esta prova ainda não foi aberta.' : 'Esta prova já foi encerrada.' };
  var aluno = alunoPorMatricula_(req.matricula);
  if (!aluno) return { ok: false, erro: 'Matrícula não encontrada nesta turma.' };
  if (jaEnviou_(prova.id, aluno.matricula)) return { ok: false, erro: 'Você já enviou esta prova.' };
  var itens = lerQuestoes_(prova.id, prova.questoes, prova.alternativas);   // [] = cartão-resposta
  var r = {
    ok: true, prova: prova.id, nome: aluno.nome,
    questoes: prova.questoes, alternativas: prova.alternativas,
    restante_s: st.restante_s,
    itens: itens,
    umaPorVez: prova.umaPorVez
  };
  // Ordem própria do aluno: só quando a prova tem enunciados na tela (no modo
  // cartão-resposta a numeração precisa bater com o quadro/folha do professor).
  if (prova.embaralhar && itens.length > 0) {
    var sorteio = embaralharPara_(prova.id, aluno.matricula, prova.questoes, prova.alternativas, itens);
    r.ordem = sorteio.ordem;         // ordem[k] = índice original (0-based) da k-ésima questão exibida
    r.altOrdem = sorteio.altOrdem;   // altOrdem[orig][j] = índice original da j-ésima alternativa exibida
  }
  return r;
}

/* ---------------- embaralhamento por aluno ----------------
   Determinístico: a mesma prova + matrícula produz sempre a mesma ordem (recarregar
   a página não muda nada), e matrículas diferentes produzem ordens diferentes.
   O gabarito não participa: o navegador devolve as respostas já na ordem original. */

function embaralharPara_(provaId, matricula, nQuestoes, nAlternativas, itens) {
  var rnd = geradorAleatorio_(provaId + '|' + matricula);
  var ordem = permutacao_(nQuestoes, rnd);
  var comTexto = {};
  itens.forEach(function (it) {
    if (it.alternativas && it.alternativas.some(function (t) { return t; })) comTexto[it.n - 1] = true;
  });
  var altOrdem = [];
  for (var i = 0; i < nQuestoes; i++) {
    // alternativas só são embaralhadas quando têm texto (letras soltas precisam ficar A, B, C…)
    altOrdem.push(comTexto[i] ? permutacao_(nAlternativas, rnd) : permutacaoIdentidade_(nAlternativas));
  }
  return { ordem: ordem, altOrdem: altOrdem };
}

function geradorAleatorio_(semente) {
  // hash FNV-1a da semente → estado inicial de um gerador mulberry32
  var h = 2166136261;
  for (var i = 0; i < semente.length; i++) { h ^= semente.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  var a = h || 1;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function permutacao_(n, rnd) {
  var p = permutacaoIdentidade_(n);
  for (var i = n - 1; i > 0; i--) {          // Fisher–Yates
    var j = Math.floor(rnd() * (i + 1));
    var t = p[i]; p[i] = p[j]; p[j] = t;
  }
  return p;
}

function permutacaoIdentidade_(n) {
  var p = [];
  for (var i = 0; i < n; i++) p.push(i);
  return p;
}

function enviar_(req) {
  var prova = provaPorCodigo_(req.codigo);
  if (!prova) return { ok: false, erro: 'Código de prova inválido.' };
  var st = situacao_(prova);
  if (st.estado === 'fechada') return { ok: false, erro: 'Esta prova não está aberta.' };
  if (st.estado === 'encerrada' && st.atraso_s > TOLERANCIA_S) return { ok: false, erro: 'O tempo da prova terminou.' };
  var aluno = alunoPorMatricula_(req.matricula);
  if (!aluno) return { ok: false, erro: 'Matrícula não encontrada nesta turma.' };
  if (jaEnviou_(prova.id, aluno.matricula)) return { ok: false, erro: 'Você já enviou esta prova.' };

  var resp = String(req.respostas || '').toUpperCase().replace(/[^A-J-]/g, '');
  resp = (resp + Array(prova.questoes + 1).join('-')).slice(0, prova.questoes);
  var c = corrigir_(resp, prova.gabarito, prova.questoes);
  gravarLinha_(ABA_RESP, [
    new Date(), prova.id, aluno.matriculaOriginal, aluno.nome, resp, c.acertos, c.nota,
    Number(req.saidas) || 0, Math.round(Number(req.tempoFora) || 0)
  ], 3);
  var r = { ok: true, mensagem: 'Respostas recebidas.' };
  if (prova.mostrarNota) { r.nota = c.nota; r.acertos = c.acertos; r.questoes = prova.questoes; }
  return r;
}

function registrarEvento_(req) {
  var prova = provaPorCodigo_(req.codigo);
  if (!prova) return { ok: false };
  gravarLinha_(ABA_EVT, [
    new Date(), prova.id, String(req.matricula || '').trim(), String(req.evento || '').slice(0, 30), String(req.detalhe || '').slice(0, 200)
  ], 3);
  return { ok: true };
}

/* Acrescenta uma linha à aba, forçando a coluna indicada (1 = A) a ser texto.
   Sem isso o Sheets converte "001" em 1 e a matrícula perde os zeros à esquerda. */
function gravarLinha_(aba, valores, colunaTexto) {
  var sh = aba_(aba);
  var linha = sh.getLastRow() + 1;
  var rg = sh.getRange(linha, 1, 1, valores.length);
  if (colunaTexto) sh.getRange(linha, colunaTexto).setNumberFormat('@');
  rg.setValues([valores]);
}

/* ---------------- ações do professor ---------------- */

function painel_(req) {
  if (!chaveOk_(req.chave)) return { ok: false, erro: 'Chave inválida.' };
  var cadastradas = contarQuestoes_();
  var provas = lerProvas_().map(function (p) {
    var st = situacao_(p);
    return { id: p.id, codigo: p.codigo, questoes: p.questoes, gabarito: p.gabarito, duracao: p.duracao,
             estado: st.estado, restante_s: st.restante_s, questoesCadastradas: cadastradas[p.id] || 0,
             embaralhar: p.embaralhar, umaPorVez: p.umaPorVez };
  });
  var r = { ok: true, provas: provas, agora: new Date().toISOString() };
  var sel = req.prova || (provas.filter(function (p) { return p.estado === 'aberta'; })[0] || {}).id;
  if (sel) {
    var alunos = lerAlunos_();
    var enviados = {};
    linhas_(ABA_RESP).forEach(function (l) {
      if (String(l[1]).trim() === sel && !enviados[normMat_(l[2])]) {
        enviados[normMat_(l[2])] = { matricula: normMat_(l[2]), nome: l[3], respostas: l[4], acertos: l[5], nota: l[6],
                                   saidas: l[7], tempoFora: l[8], hora: fmtHora_(l[0]) };
      }
    });
    var saidasAoVivo = {};
    linhas_(ABA_EVT).forEach(function (l) {
      if (String(l[1]).trim() === sel && l[3] === 'saiu') saidasAoVivo[normMat_(l[2])] = (saidasAoVivo[normMat_(l[2])] || 0) + 1;
    });
    r.prova = sel;
    r.alunos = alunos.map(function (a) {
      var e = enviados[a.matricula];
      return e ? Object.assign({ enviou: true }, e)
               : { enviou: false, matricula: a.matricula, nome: a.nome, saidas: saidasAoVivo[a.matricula] || 0 };
    });
  }
  return r;
}

function abrirFechar_(req, abrir) {
  if (!chaveOk_(req.chave)) return { ok: false, erro: 'Chave inválida.' };
  var sh = aba_(ABA_PROVAS);
  var dados = sh.getDataRange().getValues();
  for (var i = 1; i < dados.length; i++) {
    if (String(dados[i][0]).trim() === String(req.prova)) {
      if (abrir) { sh.getRange(i + 1, 8, 1, 2).setValues([[new Date(), '']]); }
      else { sh.getRange(i + 1, 9).setValue(new Date()); }
      return { ok: true };
    }
  }
  return { ok: false, erro: 'Prova não encontrada.' };
}

/* ---------------- utilitários ---------------- */

function corrigir_(resp, gabarito, n) {
  var acertos = 0;
  for (var i = 0; i < n; i++) {
    var g = gabarito.charAt(i);
    if (g === '*' || (g && g !== '-' && resp.charAt(i) === g)) acertos++;   // '*' = questão anulada
  }
  return { acertos: acertos, nota: Math.round(100 * acertos / n) / 10 };
}

function situacao_(p) {
  var agora = Date.now();
  if (!(p.inicio instanceof Date)) return { estado: 'fechada', restante_s: 0 };
  var fimPrevisto = p.inicio.getTime() + p.duracao * 60000;
  var fim = (p.fim instanceof Date) ? Math.min(p.fim.getTime(), fimPrevisto) : fimPrevisto;
  if (agora < fim) return { estado: 'aberta', restante_s: Math.round((fim - agora) / 1000) };
  return { estado: 'encerrada', restante_s: 0, atraso_s: Math.round((agora - fim) / 1000) };
}

function lerProvas_() {
  return linhas_(ABA_PROVAS).filter(function (l) { return String(l[0]).trim(); }).map(function (l) {
    var n = parseInt(l[2], 10) || 0;
    return {
      id: String(l[0]).trim(), codigo: String(l[1]).trim().toUpperCase(), questoes: n,
      alternativas: Math.min(10, Math.max(2, parseInt(l[3], 10) || 5)),
      gabarito: String(l[4]).toUpperCase().replace(/[^A-J*-]/g, ''),
      duracao: Number(l[5]) || 5, mostrarNota: /^s/i.test(String(l[6])),
      embaralhar: /^s/i.test(String(l[9] == null ? '' : l[9])),     // coluna J
      umaPorVez: /^s/i.test(String(l[10] == null ? '' : l[10])),    // coluna K
      inicio: l[7], fim: l[8]
    };
  });
}

function provaPorCodigo_(codigo) {
  var c = String(codigo || '').trim().toUpperCase();
  if (!c) return null;
  var lista = lerProvas_().filter(function (p) { return p.codigo === c; });
  return lista.filter(function (p) { return situacao_(p).estado === 'aberta'; })[0] || lista[0] || null;
}

/* Enunciados e alternativas da aba Questoes para uma prova. O gabarito NÃO
   vem daqui (continua na aba Provas e nunca é enviado ao navegador). */
function lerQuestoes_(provaId, n, alternativas) {
  if (!ss_().getSheetByName(ABA_QUEST)) return [];
  var itens = [];
  linhas_(ABA_QUEST).forEach(function (l) {
    if (String(l[0]).trim() !== provaId) return;
    var num = parseInt(l[1], 10);
    if (!num || num < 1 || num > n) return;
    var alts = [];
    for (var a = 0; a < alternativas; a++) alts.push(texto_(l[3 + a]));
    var enunciado = texto_(l[2]);
    if (!enunciado && !alts.join('')) return;                     // linha vazia
    itens.push({ n: num, enunciado: enunciado, alternativas: alts });
  });
  return itens;
}

function contarQuestoes_() {
  var c = {};
  if (!ss_().getSheetByName(ABA_QUEST)) return c;
  linhas_(ABA_QUEST).forEach(function (l) {
    var id = String(l[0]).trim();
    if (id && parseInt(l[1], 10) && (texto_(l[2]) || texto_(l[3]))) c[id] = (c[id] || 0) + 1;
  });
  return c;
}

function texto_(v) { return v == null ? '' : String(v).trim(); }

function lerAlunos_() {
  return linhas_(ABA_ALUNOS).filter(function (l) { return String(l[0]).trim(); })
    .map(function (l) { return { matricula: normMat_(l[0]), matriculaOriginal: String(l[0]).trim(), nome: String(l[1]).trim() }; });
}

function alunoPorMatricula_(m) {
  var alvo = normMat_(m);
  return lerAlunos_().filter(function (a) { return a.matricula === alvo; })[0] || null;
}

function jaEnviou_(provaId, matricula) {
  return linhas_(ABA_RESP).some(function (l) { return String(l[1]).trim() === provaId && normMat_(l[2]) === matricula; });
}

/* Chave de comparação de matrícula: só dígitos e sem zeros à esquerda, para que
   "001" (aba Alunos) e 1 (número gravado pelo Sheets) sejam a mesma matrícula. */
function normMat_(m) { return String(m == null ? '' : m).replace(/\D/g, '').replace(/^0+(?=\d)/, ''); }

function linhas_(aba) {
  var sh = ss_().getSheetByName(aba);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
}

function chaveOk_(chave) {
  var k = PropertiesService.getScriptProperties().getProperty('CHAVE_PROFESSOR');
  return !!k && String(chave || '') === k;
}

function comTrava_(fn) {
  var trava = LockService.getScriptLock();
  trava.waitLock(25000);
  try { return fn(); } finally { trava.releaseLock(); }
}

function fmtHora_(d) {
  return (d instanceof Date) ? Utilities.formatDate(d, 'America/Sao_Paulo', 'HH:mm:ss') : '';
}

function saida_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}