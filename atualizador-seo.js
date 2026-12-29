import axios from 'axios';
import { google } from 'googleapis';

const BLOG_ID = '2435792559888581201';
const FIREBASE_BASE_URL = 'https://meublog-apks-default-rtdb.firebaseio.com';
const FORCAR_INDEXACAO = String(process.env.FORCAR_INDEXACAO || '').toLowerCase() === 'true';

const oauth2Client = new google.auth.OAuth2(
  process.env.CLIENT_ID,
  process.env.CLIENT_SECRET,
  'https://developers.google.com/oauthplayground'
);

oauth2Client.setCredentials({
  refresh_token: process.env.REFRESH_TOKEN,
});

const blogger = google.blogger({ version: 'v3', auth: oauth2Client });

function normalizarUrlCanonica(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url.trim());
    ['m', 'v', 'ver', 'version', 'fbclid', 'gclid'].forEach((k) => parsed.searchParams.delete(k));
    parsed.hash = '';
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split('?')[0].split('#')[0].trim();
  }
}

function ehUrlDePostReal(url) {
  const canonica = normalizarUrlCanonica(url);
  if (!canonica) return false;
  try {
    const parsed = new URL(canonica);
    const pathname = parsed.pathname.toLowerCase();
    const ehRaizOuBusca =
      pathname === '/' ||
      pathname === '' ||
      pathname.startsWith('/search') ||
      pathname.startsWith('/p/');
    return !ehRaizOuBusca && pathname.endsWith('.html');
  } catch {
    return false;
  }
}

function obterCredenciaisIndexing() {
  const raw =
    process.env.GOOGLE_INDEXING_CREDENTIALS ||
    process.env.GOOGLE_INDEXING ||
    process.env.GOOGLE_CREDENTIALS;

  if (!raw) return null;

  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (parsed.private_key && typeof parsed.private_key === 'string') {
    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('JSON da Service Account sem client_email ou private_key.');
  }
  return parsed;
}

async function notificarGoogleIndexing(urlPost) {
  try {
    const urlCanonica = normalizarUrlCanonica(urlPost);
    if (!ehUrlDePostReal(urlCanonica)) {
      console.warn(`⚠️ URL ignorada por não ser post individual: ${urlPost || '(vazia)'}`);
      return false;
    }

    const serviceAccountKey = obterCredenciaisIndexing();
    if (!serviceAccountKey) {
      console.warn('⚠️ Credenciais da Google Indexing API não encontradas no ambiente.');
      return false;
    }

    const jwtClient = new google.auth.JWT({
      email: serviceAccountKey.client_email,
      key: serviceAccountKey.private_key,
      scopes: ['https://www.googleapis.com/auth/indexing'],
    });

    const tokenData = await jwtClient.authorize();
    const accessToken = tokenData?.access_token || jwtClient.credentials?.access_token;
    if (!accessToken) {
      console.error('❌ Não foi possível obter accessToken da Service Account.');
      return false;
    }

    const res = await axios.post(
      'https://indexing.googleapis.com/v3/urlNotifications:publish',
      { url: urlCanonica, type: 'URL_UPDATED' },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        timeout: 20000,
      }
    );

    const ok = res.status >= 200 && res.status < 300;
    console.log(`📡 Google Indexing API notificada: ${urlCanonica} (status ${res.status})`);
    return ok;
  } catch (err) {
    const detalhe = err.response?.data?.error?.message || err.response?.data || err.message;
    console.error(`❌ Erro Google Indexing para ${urlPost}:`, detalhe);
    return false;
  }
}

function limparNomeJogo(nome) {
  if (!nome) return '';
  return nome
    .toString()
    .replace(/^(sobre\s+(o|a|os|as)|about)\s+/i, '')
    .replace(/MOD\s*(APK|MENU)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function obterRecursosDoJogo(jogo) {
  if (jogo.recursos_mod) {
    if (Array.isArray(jogo.recursos_mod) && jogo.recursos_mod.length > 0) {
      return jogo.recursos_mod.map((r) => String(r).trim()).filter((r) => r !== '');
    }
    if (typeof jogo.recursos_mod === 'string' && jogo.recursos_mod.trim() !== '') {
      return jogo.recursos_mod.split(',').map((r) => r.trim()).filter((r) => r !== '');
    }
  }
  return ['Mod Menu Atualizado', 'Recursos Ilimitados', 'Sem Anúncios'];
}

function normalizarVersaoSpan(texto) {
  if (!texto) return '';
  const limpa = texto.toString().trim().toLowerCase();
  return limpa.startsWith('v') ? limpa : 'v' + limpa;
}

function formatarTituloComVersao(tituloAtual, versaoMinuscula, ehModMenu) {
  const base = (tituloAtual || '')
    .replace(/^(sobre\s+(o|a|os|as)|about)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!versaoMinuscula) return base;

  if (/\bv?\d+(?:\.\d+){1,4}\b/i.test(base)) {
    return base.replace(/\bv?\d+(?:\.\d+){1,4}\b/i, versaoMinuscula);
  }

  if (/\b(MOD\s*MENU|MOD\s*APK)\b/i.test(base)) {
    return base.replace(/\b(MOD\s*MENU|MOD\s*APK)\b/i, `${versaoMinuscula} $1`);
  }

  const tag = ehModMenu ? 'MOD MENU' : 'MOD APK';
  return `${base} ${versaoMinuscula} ${tag}`.replace(/\s+/g, ' ').trim();
}

function gerarDescricaoPesquisaBot(nomeJogo, versao, recursos, ehModMenu) {
  const vBruta = (versao || '1.0').toString().trim();
  const vFormatada = vBruta.toLowerCase().startsWith('v') ? 'V' + vBruta.substring(1) : 'V' + vBruta;

  const nomeLimpo = limparNomeJogo(nomeJogo);
  const tagMod = ehModMenu ? 'MOD MENU' : 'MOD APK';
  const funcoesStr = recursos.slice(0, 2).join(' e ');

  let desc = `Baixar ${nomeLimpo} ${tagMod} ${vFormatada} com ${funcoesStr} para Android. Versão atualizada, segura e com download direto!`;
  desc = desc.replace(/\s+/g, ' ').trim();

  if (desc.length > 150) {
    desc = desc.substring(0, 147) + '...';
  }
  return desc;
}

async function sincronizarDescricoesSEO() {
  try {
    console.log('📡 Buscando jogos no Firebase para verificar mudanças de versão...');
    if (FORCAR_INDEXACAO) {
      console.log('⚡ FORCAR_INDEXACAO=true ativo: posts sem mudança também serão enviados à Indexing API.');
    }

    const res = await axios.get(`${FIREBASE_BASE_URL}/jogos.json`, { timeout: 20000 });
    const jogos = res.data;

    if (!jogos) {
      console.log('⚠️ Nenhum jogo encontrado no Firebase.');
      return;
    }

    let atualizados = 0;
    let indexados = 0;

    for (const idJogo in jogos) {
      const jogo = jogos[idJogo];
      if (!jogo || !jogo.blogger_post_id) continue;

      const nomeJogo = jogo.nome || idJogo.replace(/-/g, ' ');
      const recursos = obterRecursosDoJogo(jogo);
      const textoCompleto = `${limparNomeJogo(nomeJogo)} ${recursos.join(' ')}`.toLowerCase();
      const ehModMenu = textoCompleto.includes('mod menu') || textoCompleto.includes('menu');
      const novaDescricao = gerarDescricaoPesquisaBot(nomeJogo, jogo.versao, recursos, ehModMenu);

      const vBruta = (jogo.versao || '').toString().trim();
      const versaoMinuscula = normalizarVersaoSpan(vBruta);
      if (!versaoMinuscula) {
        console.log(`⏭ Sem versão válida no Firebase para "${idJogo}".`);
        continue;
      }

      const versaoNovaFormatada = 'V' + versaoMinuscula.substring(1);

      try {
        const postAtual = await blogger.posts.get({
          blogId: BLOG_ID,
          postId: jogo.blogger_post_id,
        });

        let htmlContent = postAtual.data.content || '';
        const tituloAtual = postAtual.data.title || nomeJogo;
        const novoTituloPost = formatarTituloComVersao(tituloAtual, versaoMinuscula, ehModMenu);

        const spanVersaoRegex = /(<span\s+id=["']rawPostVersion["'][^>]*>)(.*?)(<\/span>)/i;
        const matchSpan = htmlContent.match(spanVersaoRegex);
        const versaoAtualNoPost = matchSpan ? normalizarVersaoSpan(matchSpan[2]) : '';

        const metaTagRegex = /<meta\s+name=["']description["']\s+content=["'].*?["']\s*\/?>/i;
        const temMetaTag = metaTagRegex.test(htmlContent);

        const versaoMudou = versaoAtualNoPost !== versaoMinuscula;

        const urlCandidata = normalizarUrlCanonica(
          postAtual.data?.url || jogo.post_url
        );

        if (!versaoMudou) {
          console.log(`⏭ Sem mudança de versão em "${idJogo}" (${versaoAtualNoPost}).`);
          if (FORCAR_INDEXACAO && ehUrlDePostReal(urlCandidata)) {
            const ok = await notificarGoogleIndexing(urlCandidata);
            if (ok) indexados++;
          }
          continue;
        }

        console.log(`\n🔄 Atualizando "${idJogo}" (${versaoAtualNoPost || 'vazio'} ➡️ ${versaoMinuscula})...`);

        const novaMetaTag = `<meta name="description" content="${novaDescricao}" />`;
        htmlContent = temMetaTag
          ? htmlContent.replace(metaTagRegex, novaMetaTag)
          : `${novaMetaTag}\n${htmlContent}`;

        if (matchSpan) {
          htmlContent = htmlContent.replace(spanVersaoRegex, `$1${versaoMinuscula}$3`);
        } else {
          htmlContent = `<span id="rawPostVersion" class="cyanPostVersionDisplay" style="display:none;">${versaoMinuscula}</span>\n${htmlContent}`;
        }

        const descCaixaAtual = postAtual.data.searchDescription || '';
        let novaDescCaixa = descCaixaAtual;
        const regexVersao = /v\d+(\.\d+)*/gi;

        if (descCaixaAtual) {
          novaDescCaixa = regexVersao.test(descCaixaAtual)
            ? descCaixaAtual.replace(regexVersao, versaoNovaFormatada)
            : `${descCaixaAtual.trim()} ${versaoNovaFormatada}`;
        } else {
          novaDescCaixa = novaDescricao;
        }

        if (novaDescCaixa.length > 150) {
          novaDescCaixa = novaDescCaixa.substring(0, 147) + '...';
        }

        const atualizado = await blogger.posts.update({
          blogId: BLOG_ID,
          postId: jogo.blogger_post_id,
          requestBody: {
            title: novoTituloPost,
            content: htmlContent,
            searchDescription: novaDescCaixa,
            labels: postAtual.data.labels || [],
          },
        });

        const urlRealDoPost = normalizarUrlCanonica(
          atualizado.data?.url || postAtual.data?.url || jogo.post_url
        );
        atualizados++;

        console.log(`✅ Post atualizado: ${novoTituloPost} | ${urlRealDoPost || jogo.blogger_post_id}`);
        const okIndex = await notificarGoogleIndexing(urlRealDoPost);
        if (okIndex) indexados++;

        if (urlRealDoPost && jogo.post_url !== urlRealDoPost) {
          await axios.patch(`${FIREBASE_BASE_URL}/jogos/${idJogo}.json`, {
            post_url: urlRealDoPost,
          });
        }
      } catch (errPost) {
        if (errPost.code === 404 || (errPost.message && errPost.message.includes('not found'))) {
          console.warn(`⚠️ Post antigo removido no Blogger (${idJogo}). Limpando Firebase...`);
          await axios.patch(`${FIREBASE_BASE_URL}/jogos/${idJogo}.json`, {
            blogger_post_id: null,
            postado_blogger: false,
            post_url: null,
          });
        } else {
          console.error(`❌ Erro no post "${idJogo}":`, errPost.message);
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    console.log(`\n🎉 Finalizado! Atualizados: ${atualizados} | Indexados (API 2xx): ${indexados}`);
  } catch (error) {
    console.error('❌ Erro geral no robô:', error.message);
  }
}

sincronizarDescricoesSEO();
