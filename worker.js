
const SESSION_COOKIE = "eternal_session";
const STATE_COOKIE = "eternal_oauth_state";
const SESSION_TTL = 60 * 60 * 24 * 30;

function cookieValue(request, name) {
    const cookieHeader = request.headers.get("Cookie") || "";

    const item = cookieHeader
        .split(";")
        .map(value => value.trim())
        .find(value => value.startsWith(name + "="));

    if (!item) return null;

    try {
        return decodeURIComponent(item.slice(name.length + 1));
    } catch {
        return null;
    }
}

function cookie(name, value, maxAge) {
    return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearCookie(name) {
    return `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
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

    return Array.from(array, byte =>
        byte.toString(16).padStart(2, "0")
    ).join("");
}

function redirect(location, cookies = []) {
    const headers = new Headers();

    headers.set("Location", location);
    headers.set("Cache-Control", "no-store");

    for (const value of cookies) {
        headers.append("Set-Cookie", value);
    }

    return new Response(null, {
        status: 302,
        headers
    });
}

function authError(message, status = 400) {
    return new Response(message, {
        status,
        headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
            "Set-Cookie": clearCookie(STATE_COOKIE)
        }
    });
}

async function handleRequest(request, env) {
    const url = new URL(request.url);

    // LOGIN COM DISCORD
    if (url.pathname === "/auth/discord" && request.method === "GET") {
        if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
            return new Response("As credenciais do Discord não estão configuradas.", {
                status: 500
            });
        }

        const state = randomToken();
        const redirectUri = `${url.origin}/auth/callback`;

        const authorize = new URL("https://discord.com/oauth2/authorize");

        authorize.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
        authorize.searchParams.set("response_type", "code");
        authorize.searchParams.set("redirect_uri", redirectUri);
        authorize.searchParams.set("scope", "identify");
        authorize.searchParams.set("state", state);

        return redirect(authorize.toString(), [
            cookie(STATE_COOKIE, state, 600)
        ]);
    }

    // CALLBACK DO DISCORD
    if (url.pathname === "/auth/callback" && request.method === "GET") {
        const returnedState = url.searchParams.get("state");
        const savedState = cookieValue(request, STATE_COOKIE);
        const code = url.searchParams.get("code");

        if (!code || !returnedState || !savedState || returnedState !== savedState) {
            return authError(
                "Falha na autenticação do Discord. Volte ao site e tente novamente."
            );
        }

        const redirectUri = `${url.origin}/auth/callback`;

        // SOLICITAR TOKEN AO DISCORD
        const tokenResponse = await fetch(
            "https://discord.com/api/oauth2/token",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: new URLSearchParams({
                    client_id: env.DISCORD_CLIENT_ID,
                    client_secret: env.DISCORD_CLIENT_SECRET,
                    grant_type: "authorization_code",
                    code,
                    redirect_uri: redirectUri
                })
            }
        );

        if (!tokenResponse.ok) {
            console.error("Discord token error:", tokenResponse.status);

            return authError(
                "O Discord não autorizou o login. Verifique a configuração OAuth2.",
                502
            );
        }

        const tokenData = await tokenResponse.json();

        if (!tokenData.access_token) {
            return authError("O Discord não retornou um token válido.", 502);
        }

        // OBTER DADOS DO USUÁRIO
        const userResponse = await fetch(
            "https://discord.com/api/users/@me",
            {
                headers: {
                    Authorization: `Bearer ${tokenData.access_token}`
                }
            }
        );

        if (!userResponse.ok) {
            console.error("Discord user error:", userResponse.status);

            return authError(
                "Não foi possível obter os dados da conta Discord.",
                502
            );
        }

        const discordUser = await userResponse.json();

        // CRIAR SESSÃO
        const sessionId = randomToken();

        const safeUser = {
            id: String(discordUser.id),
            username: String(discordUser.username || ""),
            global_name: String(discordUser.global_name || ""),
            avatar: discordUser.avatar
                ? String(discordUser.avatar)
                : null
        };

        await env.SESSIONS.put(
            sessionId,
            JSON.stringify(safeUser),
            {
                expirationTtl: SESSION_TTL
            }
        );

        // REDIRECIONAR E ENVIAR OS DOIS COOKIES
        return redirect("/", [
            cookie(SESSION_COOKIE, sessionId, SESSION_TTL),
            clearCookie(STATE_COOKIE)
        ]);
    }

    // VERIFICAR USUÁRIO LOGADO
    if (url.pathname === "/api/me" && request.method === "GET") {
        const sessionId = cookieValue(request, SESSION_COOKIE);

        if (!sessionId) {
            return json({ user: null });
        }

        const stored = await env.SESSIONS.get(sessionId);

        if (!stored) {
            return json({ user: null });
        }

        try {
            return json({
                user: JSON.parse(stored)
            });
        } catch {
            return json({ user: null });
        }
    }

    // FAZER LOGOUT
    if (url.pathname === "/auth/logout" && request.method === "POST") {
        const sessionId = cookieValue(request, SESSION_COOKIE);

        if (sessionId) {
            await env.SESSIONS.delete(sessionId);
        }

        const headers = new Headers();

        headers.set("Content-Type", "application/json; charset=utf-8");
        headers.set("Cache-Control", "no-store");
        headers.append("Set-Cookie", clearCookie(SESSION_COOKIE));

        return new Response(
            JSON.stringify({ success: true }),
            {
                status: 200,
                headers
            }
        );
    }

    // ENTREGAR OS ARQUIVOS DO SITE
    return env.ASSETS.fetch(request);
}

export default {
    async fetch(request, env) {
        try {
            return await handleRequest(request, env);
        } catch (error) {
            console.error("Worker error:", error);

            return new Response(
                "Erro interno ao processar a solicitação.",
                {
                    status: 500,
                    headers: {
                        "Content-Type": "text/plain; charset=utf-8",
                        "Cache-Control": "no-store"
                    }
                }
            );
        }
    }
};
