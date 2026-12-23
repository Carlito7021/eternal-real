const SESSION_COOKIE = "eternal_session";
const STATE_COOKIE = "eternal_oauth_state";
const SESSION_TTL = 60 * 60 * 24 * 30;

function cookieValue(request, name) {
    const cookieHeader = request.headers.get("Cookie") || "";
    const item = cookieHeader.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
    return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
}

function cookie(name, value, maxAge) {
    return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
        }
    });
}

function randomToken(bytes = 32) {
    const array = new Uint8Array(bytes);
    crypto.getRandomValues(array);
    return Array.from(array, b => b.toString(16).padStart(2, "0")).join("");
}

function clearCookie(name) {
    return `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

async function handleRequest(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/auth/discord" && request.method === "GET") {
        const state = randomToken();
        const redirectUri = `${url.origin}/auth/callback`;
        const authorize = new URL("https://discord.com/oauth2/authorize");
        authorize.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
        authorize.searchParams.set("response_type", "code");
        authorize.searchParams.set("redirect_uri", redirectUri);
        authorize.searchParams.set("scope", "identify");
        authorize.searchParams.set("state", state);

        return new Response(null, {
            status: 302,
            headers: {
                "Location": authorize.toString(),
                "Set-Cookie": cookie(STATE_COOKIE, state, 600),
                "Cache-Control": "no-store"
            }
        });
    }

    if (url.pathname === "/auth/callback" && request.method === "GET") {
        const returnedState = url.searchParams.get("state");
        const savedState = cookieValue(request, STATE_COOKIE);
        const code = url.searchParams.get("code");

        if (!code || !returnedState || !savedState || returnedState !== savedState) {
            return new Response("Falha na autenticação do Discord. Volte ao site e tente novamente.", {
                status: 400,
                headers: { "Set-Cookie": clearCookie(STATE_COOKIE) }
            });
        }

        const redirectUri = `${url.origin}/auth/callback`;
        const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: env.DISCORD_CLIENT_ID,
                client_secret: env.DISCORD_CLIENT_SECRET,
                grant_type: "authorization_code",
                code,
                redirect_uri: redirectUri
            })
        });

        if (!tokenResponse.ok) {
            return new Response("O Discord não autorizou o login. Verifique a configuração OAuth2.", {
                status: 502,
                headers: { "Set-Cookie": clearCookie(STATE_COOKIE) }
            });
        }

        const tokenData = await tokenResponse.json();
        const userResponse = await fetch("https://discord.com/api/users/@me", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });

        if (!userResponse.ok) {
            return new Response("Não foi possível obter os dados da conta Discord.", { status: 502 });
        }

        const discordUser = await userResponse.json();
        const sessionId = randomToken();
        const safeUser = {
            id: String(discordUser.id),
            username: String(discordUser.username || ""),
            global_name: String(discordUser.global_name || ""),
            avatar: discordUser.avatar ? String(discordUser.avatar) : null
        };

        await env.SESSIONS.put(sessionId, JSON.stringify(safeUser), {
            expirationTtl: SESSION_TTL
        });

        return new Response(null, {
            status: 302,
            headers: {
                "Location": "/",
                "Set-Cookie": [
                    cookie(SESSION_COOKIE, sessionId, SESSION_TTL),
                    clearCookie(STATE_COOKIE)
                ]
            }
        });
    }

    if (url.pathname === "/api/me" && request.method === "GET") {
        const sessionId = cookieValue(request, SESSION_COOKIE);
        if (!sessionId) return json({ user: null });

        const stored = await env.SESSIONS.get(sessionId);
        if (!stored) return json({ user: null });

        try {
            return json({ user: JSON.parse(stored) });
        } catch {
            return json({ user: null });
        }
    }

    if (url.pathname === "/auth/logout" && request.method === "POST") {
        const sessionId = cookieValue(request, SESSION_COOKIE);
        if (sessionId) await env.SESSIONS.delete(sessionId);

        return new Response(JSON.stringify({ success: true }), {
            headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Set-Cookie": clearCookie(SESSION_COOKIE),
                "Cache-Control": "no-store"
            }
        });
    }

    return env.ASSETS.fetch(request);
}

export default {
    async fetch(request, env) {
        try {
            return await handleRequest(request, env);
        } catch (error) {
            console.error("Worker error:", error);
            return new Response("Erro interno ao processar a solicitação.", { status: 500 });
        }
    }
};
