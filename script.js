const panel = document.getElementById('panel');
const toast = document.getElementById('toast');
const settingsButton = document.getElementById('settings');
const launchButton = document.getElementById('launch');
const account = document.getElementById('account');


/* =========================
   BACKGROUND SLIDESHOW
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
let slideshowInterval = null;


/* PRELOAD IMAGES */

const imagensCarregadas = imagens.map((src) => {
    const img = new Image();
    img.src = src;
    return img;
});

function trocarImagem() {
    if (!hero) return;

    imagemAtual = (imagemAtual + 1) % imagens.length;

    hero.style.backgroundImage = `url("${imagens[imagemAtual]}")`;
}

if (hero) {
    hero.style.backgroundImage = `url("${imagens[0]}")`;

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
