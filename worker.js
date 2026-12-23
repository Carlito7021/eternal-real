const SESSION_COOKIE = "eternal_session";
const STATE_COOKIE = "eternal_oauth_state";
const RETURN_COOKIE = "eternal_oauth_return";

const SESSION_TTL = 60 * 60 * 24 * 30;
const POST_PREFIX = "post:";
const MAX_TITLE = 80;
const MAX_DESCRIPTION = 500;
const MAX_URL_LENGTH = 2048;

function cookieValue(request, name) {
    const cookieHeader = request.headers.get("Cookie") || "";
    const item = cookieHeader
        .split(";")
        .map(value => value.trim())
        .find(value => value.startsWith(`${name}=`));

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

function json(data, status = 200, extraHeaders = {}) {
    const headers = new Headers(extraHeaders);
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");

    return new Response(JSON.stringify(data), { status, headers });
}

function responseWithCookies(status, location, cookies) {
    const headers = new Headers({
        "Cache-Control": "no-store",
        "Location": location
    });

    for (const value of cookies) {
        headers.append("Set-Cookie", value);
    }

    return new Response(null, { status, headers });
}

function randomToken(bytes = 32) {
    const array = new Uint8Array(bytes);
    crypto.getRandomValues(array);

    return Array.from(array, byte => byte.toString(16).padStart(2, "0")).join("");
}

function safeReturnPath(value) {
    if (typeof value !== "string") return "/";
    if (!value.startsWith("/") || value.startsWith("//")) return "/";
    if (value.includes("\\") || value.includes("\r") || value.includes("\n")) return "/";

    return value;
}

async function getSessionUser(request, env) {
    const sessionId = cookieValue(request, SESSION_COOKIE);

    if (!sessionId || !env.SESSIONS) return null;

    const stored = await env.SESSIONS.get(sessionId);
    if (!stored) return null;

    try {
        return JSON.parse(stored);
    } catch {
        return null;
    }
}

function discordAvatar(user) {
    if (user.avatar) {
        const extension = user.avatar.startsWith("a_") ? "gif" : "png";

        return `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.${extension}?size=64`;
    }

    const discriminator = Number(BigInt(user.id) % 6n);

    return `https://cdn.discordapp.com/embed/avatars/${discriminator}.png`;
}

function classifyMedia(input) {
    if (typeof input !== "string" || input.length > MAX_URL_LENGTH) {
        return null;
    }

    let url;

    try {
        url = new URL(input.trim());
    } catch {
        return null;
    }

    if (url.protocol !== "https:" || url.username || url.password) {
        return null;
    }

    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname;

    // YouTube
    if (
        host === "youtube.com" ||
        host === "m.youtube.com" ||
        host === "youtu.be" ||
        host === "youtube-nocookie.com"
    ) {
        let id = "";

        if (host === "youtu.be") {
            id = path.split("/").filter(Boolean)[0] || "";
        } else if (path === "/watch") {
            id = url.searchParams.get("v") || "";
        } else {
            const match = path.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{6,})/);
            if (match) id = match[1];
        }

        if (!/^[A-Za-z0-9_-]{6,}$/.test(id)) return null;

        return {
            type: "video",
            platform: "YouTube",
            url: url.toString(),
            embedUrl: `https://www.youtube-nocookie.com/embed/${id}`
        };
    }

    // Vimeo
    if (host === "vimeo.com" || host === "player.vimeo.com") {
        const match = path.match(/^\/(?:video\/)?(\d{6,})(?:\/|$)/);
        if (!match) return null;

        return {
            type: "video",
            platform: "Vimeo",
            url: url.toString(),
            embedUrl: `https://player.vimeo.com/video/${match[1]}`
        };
    }

    // Google Drive
    if (host === "drive.google.com") {
        const match =
            path.match(/^\/file\/d\/([A-Za-z0-9_-]+)/) ||
            path.match(/^\/uc\/(?:export\/)?(?:view|download)?\/?([A-Za-z0-9_-]+)/);

        const id = match?.[1] || url.searchParams.get("id");

        if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return null;

        return {
            type: "video",
            platform: "Google Drive",
            url: url.toString(),
            embedUrl: `https://drive.google.com/file/d/${id}/preview`
        };
    }

    // Streamable
    if (host === "streamable.com") {
        const id = path.split("/").filter(Boolean)[0] || "";

        if (!/^[A-Za-z0-9]+$/.test(id)) return null;

        return {
            type: "video",
            platform: "Streamable",
            url: url.toString(),
            embedUrl: `https://streamable.com/e/${id}`
        };
    }

    // Direct image links
    const imageExtension = /\.(?:jpg|jpeg|png|webp|gif|avif)$/i.test(path);

    if (imageExtension) {
        return {
            type: "image",
            platform: "Image link",
            url: url.toString(),
            embedUrl: url.toString()
        };
    }

    return null;
}

function publicPost(post) {
    return {
        id: post.id,
        title: post.title,
        description: post.description,
        url: post.url,
        embedUrl: post.embedUrl,
        type: post.type,
        platform: post.platform,
        createdAt: post.createdAt,
        authorId: post.authorId,
        authorName: post.authorName,
        authorAvatar: post.authorAvatar
    };
}

function validPostId(id) {
    return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id);
}

function sameOriginWrite(request, url) {
    const origin = request.headers.get("Origin");

    return !origin || origin === url.origin;
}

async function listAllGalleryPosts(kv) {
    const keys = [];
    let cursor;

    do {
        const options = {
            prefix: POST_PREFIX,
            limit: 1000
        };

        if (cursor) options.cursor = cursor;

        const page = await kv.list(options);

        keys.push(...page.keys);
        cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);

    const values = await Promise.all(
        keys.map(item => kv.get(item.name, "json"))
    );

    return values
        .filter(value => value && typeof value === "object")
        .map(publicPost)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function handleRequest(request, env) {
    const url = new URL(request.url);

    // DISCORD OAUTH LOGIN
    if (url.pathname === "/auth/discord" && request.method === "GET") {
        if (!env.DISCORD_CLIENT_ID) {
            return new Response("DISCORD_CLIENT_ID não está configurado.", {
                status: 500
            });
        }

        const state = randomToken();
        const returnTo = safeReturnPath(
            url.searchParams.get("return_to") || "/"
        );

        const redirectUri = `${url.origin}/auth/callback`;

        const authorize = new URL("https://discord.com/oauth2/authorize");

        authorize.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
        authorize.searchParams.set("response_type", "code");
        authorize.searchParams.set("redirect_uri", redirectUri);
        authorize.searchParams.set("scope", "identify");
        authorize.searchParams.set("state", state);

        return responseWithCookies(302, authorize.toString(), [
            cookie(STATE_COOKIE, state, 600),
            cookie(RETURN_COOKIE, returnTo, 600)
        ]);
    }

    // DISCORD OAUTH CALLBACK
    if (url.pathname === "/auth/callback" && request.method === "GET") {
        const returnedState = url.searchParams.get("state");
        const savedState = cookieValue(request, STATE_COOKIE);
        const code = url.searchParams.get("code");

        const returnTo = safeReturnPath(
            cookieValue(request, RETURN_COOKIE) || "/"
        );

        if (!code || !returnedState || !savedState || returnedState !== savedState) {
            return responseWithCookies(400, returnTo, [
                clearCookie(STATE_COOKIE),
                clearCookie(RETURN_COOKIE)
            ]);
        }

        if (
            !env.DISCORD_CLIENT_ID ||
            !env.DISCORD_CLIENT_SECRET ||
            !env.SESSIONS
        ) {
            return new Response(
                "A configuração OAuth2 ou o KV SESSIONS está incompleta.",
                { status: 500 }
            );
        }

        const redirectUri = `${url.origin}/auth/callback`;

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
            return new Response(
                "O Discord não autorizou o login. Verifique a configuração OAuth2.",
                {
                    status: 502,
                    headers: {
                        "Cache-Control": "no-store",
                        "Set-Cookie": clearCookie(STATE_COOKIE)
                    }
                }
            );
        }

        const tokenData = await tokenResponse.json();

        const userResponse = await fetch(
            "https://discord.com/api/users/@me",
            {
                headers: {
                    Authorization: `Bearer ${tokenData.access_token}`
                }
            }
        );

        if (!userResponse.ok) {
            return new Response(
                "Não foi possível obter os dados da conta Discord.",
                {
                    status: 502,
                    headers: {
                        "Cache-Control": "no-store"
                    }
                }
            );
        }

        const discordUser = await userResponse.json();
        const sessionId = randomToken();

        const safeUser = {
            id: String(discordUser.id),
            username: String(discordUser.username || ""),
            global_name: String(discordUser.global_name || ""),
            avatar: discordUser.avatar ? String(discordUser.avatar) : null
        };

        await env.SESSIONS.put(
            sessionId,
            JSON.stringify(safeUser),
            { expirationTtl: SESSION_TTL }
        );

        return responseWithCookies(302, returnTo, [
            cookie(SESSION_COOKIE, sessionId, SESSION_TTL),
            clearCookie(STATE_COOKIE),
            clearCookie(RETURN_COOKIE)
        ]);
    }

    // CURRENT USER
    if (url.pathname === "/api/me" && request.method === "GET") {
        return json({
            user: await getSessionUser(request, env)
        });
    }

    // LOGOUT
    if (url.pathname === "/auth/logout" && request.method === "POST") {
        if (!sameOriginWrite(request, url)) {
            return json({ error: "Invalid request origin." }, 403);
        }

        const sessionId = cookieValue(request, SESSION_COOKIE);

        if (sessionId && env.SESSIONS) {
            await env.SESSIONS.delete(sessionId);
        }

        return new Response(
            JSON.stringify({ success: true }),
            {
                headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Set-Cookie": clearCookie(SESSION_COOKIE),
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff"
                }
            }
        );
    }

    // GALLERY API
    if (
        url.pathname === "/api/gallery" ||
        url.pathname.startsWith("/api/gallery/")
    ) {
        const user = await getSessionUser(request, env);

        if (!user) {
            return json({ error: "Discord login required." }, 401);
        }

        if (!env.GALLERY_POSTS) {
            return json({
                error: "Gallery KV is not configured. Bind the namespace as GALLERY_POSTS."
            }, 503);
        }

        // LIST POSTS
        if (url.pathname === "/api/gallery" && request.method === "GET") {
            const limit = Math.min(
                Math.max(
                    Number.parseInt(url.searchParams.get("limit") || "18", 10) || 18,
                    1
                ),
                40
            );

            const offset = Math.max(
                Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0,
                0
            );

            const posts = await listAllGalleryPosts(env.GALLERY_POSTS);

            return json({
                posts: posts.slice(offset, offset + limit),
                nextOffset: offset + limit < posts.length
                    ? offset + limit
                    : null,
                total: posts.length
            });
        }

        // CREATE POST
        if (url.pathname === "/api/gallery" && request.method === "POST") {
            if (!sameOriginWrite(request, url)) {
                return json({ error: "Invalid request origin." }, 403);
            }

            const body = await request.json().catch(() => null);

            if (!body || typeof body !== "object" || Array.isArray(body)) {
                return json({ error: "Invalid JSON body." }, 400);
            }

            const title = String(body.title || "")
                .trim()
                .slice(0, MAX_TITLE);

            const description = String(body.description || "")
                .trim()
                .slice(0, MAX_DESCRIPTION);

            const media = classifyMedia(body.url);

            if (!title) {
                return json({ error: "A title is required." }, 400);
            }

            if (!media) {
                return json({
                    error: "Link not supported. Use YouTube, Vimeo, Google Drive, Streamable or a direct HTTPS image URL."
                }, 415);
            }

            const id = crypto.randomUUID();
            const createdAt = new Date().toISOString();

            const post = {
                id,
                title,
                description,
                url: media.url,
                embedUrl: media.embedUrl,
                type: media.type,
                platform: media.platform,
                createdAt,
                authorId: String(user.id),
                authorName: String(
                    user.global_name || user.username || "Discord User"
                ).slice(0, 80),
                authorAvatar: discordAvatar(user)
            };

            await env.GALLERY_POSTS.put(
                `${POST_PREFIX}${id}`,
                JSON.stringify(post)
            );

            return json({
                post: publicPost(post)
            }, 201);
        }

        // DELETE OWN POST
        if (
            url.pathname === "/api/gallery/delete" &&
            request.method === "POST"
        ) {
            if (!sameOriginWrite(request, url)) {
                return json({ error: "Invalid request origin." }, 403);
            }

            const body = await request.json().catch(() => ({}));
            const id = String(body.id || "");

            if (!validPostId(id)) {
                return json({ error: "Invalid post ID." }, 400);
            }

            const key = `${POST_PREFIX}${id}`;
            const stored = await env.GALLERY_POSTS.get(key, "json");

            if (!stored) {
                return json({ error: "Post not found." }, 404);
            }

            if (String(stored.authorId) !== String(user.id)) {
                return json({
                    error: "You can only delete your own posts."
                }, 403);
            }

            await env.GALLERY_POSTS.delete(key);

            return json({ success: true });
        }

        return json({ error: "Method not allowed." }, 405);
    }

    // WEBSITE ASSETS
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
                        "Cache-Control": "no-store",
                        "Content-Type": "text/plain; charset=utf-8"
                    }
                }
            );
        }
    }
};
