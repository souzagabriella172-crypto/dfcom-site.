/*
 * Página dos alunos – Provas rápidas DFCom/UFF
 *
 * Fluxo:
 *   1. aluno digita código da prova + matrícula → ação "entrar"
 *   2. a página monta as questões, inicia o relógio e passa a registrar
 *      saídas da página (troca de aba, minimizar, outro aplicativo) → ação "saida"
 *   3. aluno envia (ou o tempo acaba e a página envia sozinha) → ação "enviar"
 *
 * O estado da prova fica no sessionStorage: se a página for recarregada sem
 * querer, as respostas marcadas não se perdem (a sessão é revalidada no
 * backend, que recusa quem já enviou ou cuja prova já encerrou).
 */
(function () {
  'use strict';

  var LETRAS = 'ABCDEFGHIJ';          // mesmas letras aceitas pelo backend
  var CHAVE_SESSAO = 'provas_dfcom_sessao';

  var $ = function (id) { return document.getElementById(id); };
  var telaEntrada = $('tela-entrada'), telaAviso = $('tela-aviso'), telaProva = $('tela-prova'), telaFim = $('tela-fim');
  var avisoEntrada = $('aviso-entrada'), avisoProva = $('aviso-prova');

  var estado = null;        // sessão atual (ver novaSessao_)
  var relogioTimer = null;
  var autoEnvioFeito = false;

  /* ---------------- utilidades de tela ---------------- */

  function mostrarTela(qual) {
    [telaEntrada, telaAviso, telaProva, telaFim].forEach(function (t) { t.classList.add('escondido'); });
    qual.classList.remove('escondido');
    window.scrollTo(0, 0);
  }

  function aviso(el, texto) {
    if (!texto) { el.classList.remove('mostrar'); el.textContent = ''; return; }
    el.textContent = texto;
    el.classList.add('mostrar');
  }

  function fmtTempo(s) {
    s = Math.max(0, Math.round(s));
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function fmtNota(n) { return Number(n).toFixed(1).replace('.', ','); }   // 8 → "8,0"

  /* ---------------- sessão ---------------- */

  function novaSessao_(codigo, matricula, dados) {
    return {
      codigo: codigo, matricula: matricula,
      prova: dados.prova, nome: dados.nome,
      questoes: dados.questoes, alternativas: dados.alternativas,
      itens: Array.isArray(dados.itens) ? dados.itens : [],   // enunciados (vazio = cartão-resposta)
      // ordem própria deste aluno (vem do servidor quando a prova é embaralhada);
      // sem embaralhar, é a ordem natural 0,1,2…
      ordem: Array.isArray(dados.ordem) ? dados.ordem : identidade(dados.questoes),
      altOrdem: Array.isArray(dados.altOrdem) ? dados.altOrdem : null,
      umaPorVez: !!dados.umaPorVez,
      atual: 0,                     // questão exibida no modo "uma por vez"
      fim: Date.now() + dados.restante_s * 1000,
      respostas: new Array(dados.questoes).fill(''),   // sempre na ORDEM ORIGINAL, com a LETRA ORIGINAL
      saidas: 0, tempoFora: 0, foraDesde: null
    };
  }

  function identidade(n) { var p = []; for (var i = 0; i < n; i++) p.push(i); return p; }

  function salvarSessao() {
    try { sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify(estado)); } catch (x) { /* sem storage: segue sem salvar */ }
  }
  function lerSessao() {
    try { return JSON.parse(sessionStorage.getItem(CHAVE_SESSAO) || 'null'); } catch (x) { return null; }
  }
  function apagarSessao() {
    try { sessionStorage.removeItem(CHAVE_SESSAO); } catch (x) { /* ignora */ }
  }

  /* ---------------- etapa 1: entrar ---------------- */

  $('form-entrada').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var codigo = $('codigo').value.trim().toUpperCase();
    var matricula = $('matricula').value.replace(/\D/g, '');
    if (!codigo || !matricula) { aviso(avisoEntrada, 'Preencha o código da prova e a matrícula.'); return; }
    entrar(codigo, matricula, null);
  });

  var entrando = false;
  function entrar(codigo, matricula, sessaoSalva) {
    if (entrando) return;                 // ignora clique duplo / recarga enquanto a 1ª chamada responde
    entrando = true;
    aviso(avisoEntrada, '');
    var botao = $('botao-entrar');
    botao.disabled = true; botao.textContent = 'Verificando…';
    ProvasApi.chamar({ acao: 'entrar', codigo: codigo, matricula: matricula }).then(function (r) {
      if (!r.ok) {
        if (sessaoSalva && /já enviou/i.test(r.erro || '')) { apagarSessao(); mostrarFim({ mensagem: 'Suas respostas desta prova já haviam sido enviadas.' }); return; }
        apagarSessao();
        aviso(avisoEntrada, r.erro || 'Não foi possível entrar na prova.');
        return;
      }
      // resposta sem os dados da prova (serviço desatualizado ou falha no meio do caminho):
      // melhor avisar do que montar uma tela vazia
      if (!r.prova || !(Number(r.questoes) > 0) || typeof r.restante_s !== 'number') {
        apagarSessao();
        aviso(avisoEntrada, 'O serviço respondeu sem os dados da prova. Tente entrar de novo; se persistir, avise o professor.');
        return;
      }
      estado = novaSessao_(codigo, matricula, r);
      // recarregou a página no meio da prova: recupera o que já estava marcado
      var retomando = sessaoSalva && sessaoSalva.prova === r.prova && Array.isArray(sessaoSalva.respostas);
      if (retomando) {
        estado.respostas = sessaoSalva.respostas.slice(0, r.questoes);
        while (estado.respostas.length < r.questoes) estado.respostas.push('');
        estado.saidas = sessaoSalva.saidas || 0;
        estado.tempoFora = sessaoSalva.tempoFora || 0;
        estado.atual = Math.min(Number(sessaoSalva.atual) || 0, r.questoes - 1);
      }
      salvarSessao();
      // primeira entrada: tela de orientações antes da prova; retomada: vai direto
      if (retomando) iniciarProva(); else mostrarAviso();
    }).catch(function (x) {
      aviso(avisoEntrada, x.message);
    }).then(function () {
      entrando = false;
      botao.disabled = false; botao.textContent = 'Entrar na prova';
    });
  }

  /* ---------------- etapa 1b: orientações antes de começar ---------------- */

  function mostrarAviso() {
    $('aviso-nome').textContent = estado.nome;
    $('aviso-prova').textContent = estado.prova;
    $('aviso-questoes').textContent = estado.questoes;
    $('ciente').checked = false;
    $('botao-comecar').disabled = true;
    mostrarTela(telaAviso);
    // o tempo da prova conta desde que o professor a abriu, então o relógio já aparece aqui
    iniciarRelogio($('aviso-relogio'));
  }
  $('ciente').addEventListener('change', function () { $('botao-comecar').disabled = !this.checked; });
  $('botao-comecar').addEventListener('click', function () { if ($('ciente').checked) iniciarProva(); });

  /* ---------------- etapa 2: prova ---------------- */

  function iniciarProva() {
    $('prova-nome-aluno').textContent = estado.nome;
    $('prova-id').textContent = estado.prova;
    $('prova-matricula').textContent = estado.matricula;
    $('total-questoes').textContent = estado.questoes;
    montarQuestoes();
    atualizarContagem();
    mostrarTela(telaProva);
    if (estado.saidas > 0) avisarSaidas();
    iniciarRelogio($('relogio'));
    ligarMonitorDeSaida();
  }

  /* Monta as questões na ORDEM DO ALUNO (estado.ordem). Cada questão exibida na
     posição k corresponde à questão original estado.ordem[k]; cada letra exibida j
     corresponde à alternativa original estado.altOrdem[orig][j]. As respostas são
     sempre guardadas e enviadas na ordem original, com a letra original — assim a
     planilha e o painel do professor não mudam em nada. */
  function montarQuestoes() {
    var cont = $('questoes');
    cont.innerHTML = '';
    var porNumero = {};
    estado.itens.forEach(function (it) { porNumero[it.n] = it; });
    cont.classList.toggle('com-enunciado', estado.itens.length > 0);
    cont.classList.toggle('uma-por-vez', estado.umaPorVez);

    for (var k = 0; k < estado.questoes; k++) {
      var i = estado.ordem[k];                       // índice original
      var item = porNumero[i + 1] || null;
      var mapaAlt = (estado.altOrdem && estado.altOrdem[i]) || identidade(estado.alternativas);

      var q = document.createElement('div');
      q.className = 'questao';
      q.dataset.pos = k;
      var cab = document.createElement('div');
      cab.className = 'num';
      cab.innerHTML = '<span>Questão ' + (k + 1) + '</span>';
      var limpar = document.createElement('button');
      limpar.type = 'button'; limpar.textContent = 'limpar'; limpar.title = 'Deixar em branco';
      limpar.dataset.q = i;
      limpar.addEventListener('click', function () { marcar(Number(this.dataset.q), ''); });
      cab.appendChild(limpar);
      q.appendChild(cab);

      // enunciado (texto vem da planilha: usa textContent, nunca innerHTML)
      if (item && item.enunciado) {
        var en = document.createElement('div');
        en.className = 'enunciado protegido';
        en.textContent = item.enunciado;
        q.appendChild(en);
      }

      var alts = document.createElement('div');
      var textoAlts = item && item.alternativas.some(function (t) { return t; });
      alts.className = 'alternativas' + (textoAlts ? ' texto protegido' : '');
      for (var j = 0; j < estado.alternativas; j++) {
        var a = mapaAlt[j];                          // índice original da alternativa
        var letraExibida = LETRAS.charAt(j), letraOriginal = LETRAS.charAt(a);
        var id = 'q' + i + letraOriginal;
        var inp = document.createElement('input');
        inp.type = 'radio'; inp.name = 'q' + i; inp.id = id; inp.value = letraOriginal;
        inp.checked = estado.respostas[i] === letraOriginal;
        inp.dataset.q = i;
        inp.addEventListener('change', function () { marcar(Number(this.dataset.q), this.value); });
        var lab = document.createElement('label');
        lab.htmlFor = id;
        if (textoAlts) {
          var sl = document.createElement('span'); sl.className = 'letra'; sl.textContent = letraExibida;
          var st = document.createElement('span'); st.className = 'txt'; st.textContent = item.alternativas[a] || '';
          lab.appendChild(sl); lab.appendChild(st);
        } else {
          lab.textContent = letraExibida;
        }
        alts.appendChild(inp); alts.appendChild(lab);
      }
      q.appendChild(alts);
      cont.appendChild(q);
    }
    bloquearCopia(cont);
    if (estado.umaPorVez) mostrarQuestao(estado.atual); else $('navegacao').classList.add('escondido');
  }

  /* ---------------- modo "uma questão por vez" ---------------- */

  function mostrarQuestao(k) {
    k = Math.max(0, Math.min(estado.questoes - 1, k));
    estado.atual = k;
    salvarSessao();
    var cards = document.querySelectorAll('#questoes .questao');
    for (var n = 0; n < cards.length; n++) cards[n].classList.toggle('escondido', n !== k);
    $('navegacao').classList.remove('escondido');
    $('nav-pos').textContent = (k + 1) + ' de ' + estado.questoes;
    $('botao-anterior').disabled = k === 0;
    $('botao-proxima').disabled = k === estado.questoes - 1;
    window.scrollTo(0, 0);
  }
  $('botao-anterior').addEventListener('click', function () { mostrarQuestao(estado.atual - 1); });
  $('botao-proxima').addEventListener('click', function () { mostrarQuestao(estado.atual + 1); });

  /* ---------------- bloqueio de cópia do enunciado ----------------
     Dificulta copiar o texto para mandar a alguém (não impede foto da tela;
     para isso serve o registro de saídas e a ordem embaralhada). */
  function bloquearCopia(el) {
    ['copy', 'cut', 'contextmenu', 'dragstart'].forEach(function (ev) {
      el.addEventListener(ev, function (e) {
        if (e.target.closest && e.target.closest('.protegido')) e.preventDefault();
      });
    });
    el.addEventListener('selectstart', function (e) {
      if (e.target.closest && e.target.closest('.protegido')) e.preventDefault();
    });
  }

  function marcar(i, letra) {
    estado.respostas[i] = letra;
    if (!letra) {
      var marcados = document.querySelectorAll('input[name="q' + i + '"]:checked');
      for (var k = 0; k < marcados.length; k++) marcados[k].checked = false;
    }
    salvarSessao();
    atualizarContagem();
  }

  function atualizarContagem() {
    var n = estado.respostas.filter(function (r) { return r; }).length;
    $('respondidas').textContent = n;
  }

  function iniciarRelogio(el) {
    function tique() {
      var restante = (estado.fim - Date.now()) / 1000;
      el.textContent = fmtTempo(restante);
      el.classList.toggle('pouco', restante <= 60);
      if (restante <= 0 && !autoEnvioFeito) {
        autoEnvioFeito = true;
        clearInterval(relogioTimer);
        aviso(avisoProva, 'O tempo acabou. Enviando as respostas marcadas…');
        enviar(true);
      }
    }
    clearInterval(relogioTimer);
    tique();
    relogioTimer = setInterval(tique, 1000);
  }

  /* ---------------- registro de saídas da página ---------------- */

  var monitorLigado = false;
  function ligarMonitorDeSaida() {
    if (monitorLigado) return;
    monitorLigado = true;
    document.addEventListener('visibilitychange', function () { document.hidden ? saiu() : voltou(); });
    window.addEventListener('blur', saiu);
    window.addEventListener('focus', voltou);
    window.addEventListener('pagehide', function () { if (emProva()) saiu(); });
    window.addEventListener('beforeunload', function (ev) {
      if (emProva()) { ev.preventDefault(); ev.returnValue = ''; }
    });
  }

  function emProva() { return estado && !estado.enviado && !telaProva.classList.contains('escondido'); }

  var dialogoAberto = false;   // confirm() tira o foco da janela; não é saída do aluno
  function saiu() {
    if (!emProva() || estado.foraDesde || dialogoAberto) return;
    estado.foraDesde = Date.now();
    estado.saidas++;
    salvarSessao();
    ProvasApi.avisar({ acao: 'saida', codigo: estado.codigo, matricula: estado.matricula, evento: 'saiu', detalhe: 'saída nº ' + estado.saidas });
  }

  function voltou() {
    if (!estado || !estado.foraDesde) return;
    var fora = (Date.now() - estado.foraDesde) / 1000;
    estado.tempoFora += fora;
    estado.foraDesde = null;
    salvarSessao();
    ProvasApi.avisar({ acao: 'saida', codigo: estado.codigo, matricula: estado.matricula, evento: 'voltou', detalhe: Math.round(fora) + ' s fora' });
    avisarSaidas();
  }

  function avisarSaidas() {
    aviso(avisoProva, 'Registramos que você saiu desta página ' + estado.saidas + (estado.saidas === 1 ? ' vez' : ' vezes') +
      ' (' + Math.round(estado.tempoFora) + ' s no total). O professor é informado.');
  }

  /* ---------------- etapa 3: enviar ---------------- */

  $('form-prova').addEventListener('submit', function (ev) {
    ev.preventDefault();
    enviar(false);
  });

  var enviando = false;
  function enviar(automatico) {
    if (enviando || !estado || estado.enviado) return;
    var brancas = estado.respostas.filter(function (r) { return !r; }).length;
    if (!automatico && brancas > 0) {
      dialogoAberto = true;
      var segue = confirm(brancas + (brancas === 1 ? ' questão está' : ' questões estão') + ' em branco. Enviar mesmo assim?');
      setTimeout(function () { dialogoAberto = false; }, 300);
      if (!segue) return;
    }

    enviando = true;
    var botao = $('botao-enviar');
    botao.disabled = true; botao.textContent = 'Enviando…';
    if (estado.foraDesde) voltou();   // fecha um intervalo "fora" ainda aberto

    var respostas = estado.respostas.map(function (r) { return r || '-'; }).join('');
    ProvasApi.chamar({
      acao: 'enviar', codigo: estado.codigo, matricula: estado.matricula,
      respostas: respostas, saidas: estado.saidas, tempoFora: Math.round(estado.tempoFora)
    }).then(function (r) {
      if (!r.ok) {
        if (/já enviou/i.test(r.erro || '')) { concluir({ mensagem: 'Suas respostas desta prova já haviam sido enviadas.' }); return; }
        if (/tempo da prova terminou|não está aberta/i.test(r.erro || '')) {
          concluir({ mensagem: r.erro, semEnvio: true }); return;
        }
        aviso(avisoProva, r.erro || 'Não foi possível enviar. Tente novamente.');
        enviando = false; botao.disabled = false; botao.textContent = 'Enviar respostas';
        return;
      }
      concluir(r);
    }).catch(function (x) {
      aviso(avisoProva, x.message + ' Suas respostas continuam marcadas; tente enviar de novo.');
      enviando = false; botao.disabled = false; botao.textContent = 'Enviar respostas';
      if (automatico) { autoEnvioFeito = false; }
    });
  }

  function concluir(r) {
    estado.enviado = true;
    clearInterval(relogioTimer);
    apagarSessao();
    mostrarFim(r);
  }

  function mostrarFim(r) {
    $('fim-mensagem').textContent = r.mensagem || 'Respostas recebidas.';
    var nota = $('fim-nota');
    if (typeof r.nota !== 'undefined') {
      nota.textContent = 'Nota: ' + fmtNota(r.nota) + ' — ' + r.acertos + ' de ' + r.questoes + ' acertos.';
      nota.classList.add('mostrar');
    } else {
      nota.classList.remove('mostrar');
    }
    $('fim-detalhe').textContent = r.semEnvio ? 'Nenhuma resposta foi registrada. Procure o professor.' : 'Você já pode fechar esta página.';
    if (r.semEnvio) $('tela-fim').querySelector('h1').textContent = 'Envio não realizado';
    mostrarTela(telaFim);
  }

  /* ---------------- início ---------------- */

  (function iniciar() {
    if (!ProvasApi.configurado()) {
      aviso(avisoEntrada, 'O serviço de provas ainda não foi configurado neste site (prova/config.js).');
      $('botao-entrar').disabled = true;
      return;
    }
    var param = new URLSearchParams(location.search).get('codigo');
    if (param) $('codigo').value = param.toUpperCase();

    var salva = lerSessao();
    // só retoma uma sessão completa; qualquer coisa estranha (aba antiga, versão anterior
    // da página) é descartada e o aluno entra de novo normalmente
    if (salva && !(salva.prova && salva.nome && Number(salva.questoes) > 0 && Array.isArray(salva.respostas))) {
      apagarSessao(); salva = null;
    }
    if (salva && salva.codigo && salva.matricula && !salva.enviado) {
      $('codigo').value = salva.codigo;
      $('matricula').value = salva.matricula;
      entrar(salva.codigo, salva.matricula, salva);
    }
  })();
})();