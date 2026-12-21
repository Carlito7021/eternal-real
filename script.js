const panel = document.getElementById('panel');
const toast = document.getElementById('toast');
const settingsButton = document.getElementById('settings');
const launchButton = document.getElementById('launch');
const account = document.getElementById('account');


/* =========================
   BACKGROUND SLIDESHOW
   Crossfade simples aplicado a TODAS as imagens
========================= */

const hero = document.querySelector(".hero") ||
             document.querySelector(".background");

const imagens = [
    "fortnite-hero.png",
    "fortnite-hero 2.png",
    "fortnite-hero 3.png",
    "fortnite-hero 4.png",
];

let imagemAtual = 0;
let camadaAtiva = 0;
let slideshowInterval = null;

if (hero) {
    // Cria as duas camadas sem precisar alterar o HTML.
    const slideshow = document.createElement("div");
    slideshow.className = "background-slideshow";
    slideshow.setAttribute("aria-hidden", "true");

    const camadas = [0, 1].map(() => {
        const camada = document.createElement("div");
        camada.className = "background-slide";
        slideshow.appendChild(camada);
        return camada;
    });

    hero.prepend(slideshow);

    // Pré-carrega todas as imagens para evitar flashes durante a troca.
    imagens.forEach((src) => {
        const img = new Image();
        img.src = src;
    });

    camadas[0].style.backgroundImage = `url("${imagens[0]}")`;
    camadas[0].classList.add("is-active");

    function trocarImagem() {
        const proximaImagem = (imagemAtual + 1) % imagens.length;
        const proximaCamada = 1 - camadaAtiva;

        camadas[proximaCamada].style.backgroundImage =
            `url("${imagens[proximaImagem]}")`;

        // A mesma transição acontece em todas as passagens: 1→2, 2→3, 3→4 e 4→1.
        camadas[proximaCamada].classList.add("is-active");
        camadas[camadaAtiva].classList.remove("is-active");

        imagemAtual = proximaImagem;
        camadaAtiva = proximaCamada;
    }

    slideshowInterval = setInterval(trocarImagem, 5000);
}

// ABRIR E FECHAR CONFIGURAÇÕES
if (settingsButton && panel) {
    settingsButton.addEventListener('click', () => {
        panel.classList.toggle('show');
    });
}

// AVISO DO LAUNCHER
if (launchButton && toast) {
    launchButton.addEventListener('click', () => {
        toast.classList.add('show');
        clearTimeout(window.toastTimer);
        window.toastTimer = setTimeout(() => {
            toast.classList.remove('show');
        }, 3200);
    });
}

// LOGIN COM DISCORD
async function loadDiscordAccount() {
    if (!account) return;

    try {
        const response = await fetch('/api/me', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store'
        });

        if (!response.ok) throw new Error('Falha ao consultar sessão');

        const data = await response.json();

        if (!data.user) {
            renderLoginButton();
            return;
        }

        renderLoggedInUser(data.user);
    } catch (error) {
        // Se a API ainda não estiver configurada, mantém o botão de login.
        renderLoginButton();
    }
}

function renderLoginButton() {
    account.replaceChildren();

    const link = document.createElement('a');
    link.href = '/auth/discord';
    link.className = 'discord-login';
    link.textContent = 'LOGIN WITH DISCORD';
    account.appendChild(link);
}

function renderLoggedInUser(user) {
    account.replaceChildren();

    const profile = document.createElement('a');
    profile.className = 'discord-profile';
    profile.href = 'https://discord.com/users/' + encodeURIComponent(user.id);
    profile.target = '_blank';
    profile.rel = 'noopener noreferrer';
    profile.title = 'Ver perfil no Discord';

    const avatar = document.createElement('img');
    avatar.className = 'account-avatar';
    avatar.alt = 'Avatar do Discord';

    if (user.avatar) {
        const extension = user.avatar.startsWith('a_') ? 'gif' : 'png';
        avatar.src = `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.${extension}?size=64`;
    } else {
        avatar.src = `https://cdn.discordapp.com/embed/avatars/${Number(user.id) % 6}.png`;
    }

    const name = document.createElement('span');
    name.className = 'account-name';
    name.textContent = user.global_name || user.username || 'Discord User';

    profile.append(avatar, name);

    const logout = document.createElement('button');
    logout.className = 'discord-logout';
    logout.type = 'button';
    logout.textContent = 'LOGOUT';
    logout.addEventListener('click', logoutDiscord);

    account.append(profile, logout);
}

async function logoutDiscord() {
    try {
        const response = await fetch('/auth/logout', {
            method: 'POST',
            credentials: 'same-origin'
        });

        if (!response.ok) throw new Error('Não foi possível sair');
        renderLoginButton();
    } catch (error) {
        console.error('Erro ao desconectar do Discord:', error);
    }
}

loadDiscordAccount();
