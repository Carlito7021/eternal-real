const SESSION_COOKIE = "eternal_session";
const STATE_COOKIE = "eternal_oauth_state";
const RETURN_COOKIE = "eternal_oauth_return";
const SESSION_TTL = 60 * 60 * 24 * 30;

const MAX_IMAGE_SIZE = 12 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/webm",
    "video/quicktime"
]);

function cookieValue(request, name) {
    const cookieHeader = request.headers.get("Cookie") || "";
    const item = cookieHeader
        .split(";")
        .map(value => value.trim())
        .find(value => value.startsWith(`${name}=`));

    return item ? decodeURIComponent(item.slice(name.length + 1)) : null;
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
    return new Response(JSON.stringify(data), { status, headers });
}

function responseWithCookies(status, location, cookies) {
    const headers = new Headers({
        "Cache-Control": "no-store",
        "Location": location
    });
    for (const value of cookies) headers.append("Set-Cookie", value);
    return new Response(null, { status, headers });
}

function randomToken(bytes = 32) {
    const array = new Uint8Array(bytes);
    crypto.getRandomValues(array);
    return Array.from(array, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function getSessionUser(request, env) {
    const sessionId = cookieValue(request, SESSION_COOKIE);
    if (!sessionId) return null;

    const stored = await env.SESSIONS.get(sessionId);
    if (!stored) return null;

    try {
        return JSON.parse(stored);
    } catch {
        return null;
    }
}

function safePost(object) {
    const metadata = object.customMetadata || {};
    return {
        key: object.key,
        title: metadata.title || "Untitled post",
        description: metadata.description || "",
        category: metadata.category || "gameplay",
        type: object.httpMetadata?.contentType || metadata.contentType || "application/octet-stream",
        size: object.size,
        createdAt: metadata.createdAt || object.uploaded?.toISOString() || new Date().toISOString(),
        authorId: metadata.authorId || "",
        authorName: metadata.authorName || "Discord User",
        authorAvatar: metadata.authorAvatar || ""
    };
}

function validGalleryKey(key) {
    return typeof key === "string" &&
        /^gallery\/[0-9a-f-]+\.(jpg|png|webp|gif|mp4|webm|mov)$/i.test(key);
}

async function handleRequest(request, env) {
    const url = new URL(request.url);

    // Discord OAuth: the main site redirects to / after login by default.
    // The gallery may pass ?return_to=/gallery.html to return there after login.
    if (url.pathname === "/auth/discord" && request.method === "GET") {
        const state = randomToken();
        const requestedReturn = url.searchParams.get("return_to") || "/";
        const returnTo = requestedReturn.startsWith("/") && !requestedReturn.startsWith("//")
            ? requestedReturn
            : "/";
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

    if (url.pathname === "/auth/callback" && request.method === "GET") {
        const returnedState = url.searchParams.get("state");
        const savedState = cookieValue(request, STATE_COOKIE);
        const code = url.searchParams.get("code");
        const savedReturn = cookieValue(request, RETURN_COOKIE);
        const returnTo = savedReturn && savedReturn.startsWith("/") && !savedReturn.startsWith("//")
            ? savedReturn
            : "/";

        if (!code || !returnedState || !savedState || returnedState !== savedState) {
            const headers = new Headers({ "Cache-Control": "no-store" });
            headers.append("Set-Cookie", clearCookie(STATE_COOKIE));
            headers.append("Set-Cookie", clearCookie(RETURN_COOKIE));
            return new Response(
                "Falha na autenticação do Discord. Volte ao site e tente novamente.",
                { status: 400, headers }
            );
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
                headers: { "Set-Cookie": clearCookie(STATE_COOKIE), "Cache-Control": "no-store" }
            });
        }

        const tokenData = await tokenResponse.json();
        const userResponse = await fetch("https://discord.com/api/users/@me", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });

        if (!userResponse.ok) {
            return new Response("Não foi possível obter os dados da conta Discord.", {
                status: 502,
                headers: { "Cache-Control": "no-store" }
            });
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

        return responseWithCookies(302, returnTo, [
            cookie(SESSION_COOKIE, sessionId, SESSION_TTL),
            clearCookie(STATE_COOKIE),
            clearCookie(RETURN_COOKIE)
        ]);
    }

    // Main-site session endpoint (used by the existing Discord profile UI).
    if (url.pathname === "/api/me" && request.method === "GET") {
        return json({ user: await getSessionUser(request, env) });
    }

    // Main-site logout endpoint.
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

    // Gallery API: every endpoint requires the same Discord session as the main site.
    if (url.pathname.startsWith("/api/gallery")) {
        const user = await getSessionUser(request, env);
        if (!user) return json({ error: "Discord login required." }, 401);
        if (!env.GALLERY) {
            return json({ error: "Gallery storage is not configured. Bind an R2 bucket as GALLERY." }, 503);
        }

        if (url.pathname === "/api/gallery" && request.method === "GET") {
            const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 18, 1), 40);
            const listed = await env.GALLERY.list({
                prefix: "gallery/",
                limit,
                cursor: url.searchParams.get("cursor") || undefined,
                include: ["customMetadata", "httpMetadata"]
            });
            const posts = listed.objects
                .map(safePost)
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

            return json({ posts, cursor: listed.truncated ? listed.cursor : null });
        }

        if (url.pathname === "/api/gallery/upload" && request.method === "POST") {
            const contentLength = Number(request.headers.get("Content-Length") || 0);
            if (contentLength > MAX_VIDEO_SIZE + 1024 * 1024) {
                return json({ error: "Upload is too large." }, 413);
            }

            const form = await request.formData();
            const file = form.get("file");
            if (!(file instanceof File)) return json({ error: "Choose an image or video file." }, 400);
            if (!ALLOWED_TYPES.has(file.type)) return json({ error: "Unsupported media type." }, 415);

            const isVideo = file.type.startsWith("video/");
            const maxSize = isVideo ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE;
            if (file.size <= 0 || file.size > maxSize) {
                return json({ error: isVideo ? "Videos must be 50 MB or smaller." : "Images must be 12 MB or smaller." }, 413);
            }

            const title = String(form.get("title") || "").trim().slice(0, 80);
            const description = String(form.get("description") || "").trim().slice(0, 500);
            const categoryInput = String(form.get("category") || "gameplay").toLowerCase();
            const category = ["gameplay", "screenshots", "videos"].includes(categoryInput)
                ? categoryInput
                : "gameplay";
            if (!title) return json({ error: "A title is required." }, 400);

            const extension = {
                "image/jpeg": "jpg",
                "image/png": "png",
                "image/webp": "webp",
                "image/gif": "gif",
                "video/mp4": "mp4",
                "video/webm": "webm",
                "video/quicktime": "mov"
            }[file.type];

            const reverseTime = String(9999999999999 - Date.now()).padStart(13, "0");
            const key = `gallery/${reverseTime}-${crypto.randomUUID()}.${extension}`;
            const createdAt = new Date().toISOString();
            const authorName = String(user.global_name || user.username || "Discord User").slice(0, 80);
            const authorAvatar = user.avatar
                ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.${user.avatar.startsWith("a_") ? "gif" : "png"}?size=64`
                : `https://cdn.discordapp.com/embed/avatars/${Number(user.id) % 6}.png`;

            await env.GALLERY.put(key, file.stream(), {
                httpMetadata: {
                    contentType: file.type,
                    cacheControl: "public, max-age=86400"
                },
                customMetadata: {
                    title,
                    description,
                    category,
                    contentType: file.type,
                    createdAt,
                    authorId: String(user.id),
                    authorName,
                    authorAvatar
                }
            });

            const object = await env.GALLERY.head(key);
            return json({ post: safePost(object) }, 201);
        }

        if (url.pathname === "/api/gallery/file" && request.method === "GET") {
            const key = url.searchParams.get("key");
            if (!validGalleryKey(key)) return json({ error: "Invalid media key." }, 400);

            const object = await env.GALLERY.get(key);
            if (!object) return json({ error: "Media not found." }, 404);

            const headers = new Headers();
            object.writeHttpMetadata(headers);
            headers.set("ETag", object.httpEtag);
            headers.set("Cache-Control", "private, max-age=300");
            headers.set("X-Content-Type-Options", "nosniff");
            headers.set("Content-Disposition", "inline");
            return new Response(object.body, { headers });
        }

        if (url.pathname === "/api/gallery/delete" && request.method === "POST") {
            const body = await request.json().catch(() => ({}));
            const key = body.key;
            if (!validGalleryKey(key)) return json({ error: "Invalid post key." }, 400);

            const object = await env.GALLERY.head(key);
            if (!object) return json({ error: "Post not found." }, 404);
            if (object.customMetadata?.authorId !== String(user.id)) {
                return json({ error: "You can only delete your own posts." }, 403);
            }

            await env.GALLERY.delete(key);
            return json({ success: true });
        }

        return json({ error: "Method not allowed." }, 405);
    }

    // All other requests (HTML, CSS, JS, images, etc.) go to the site's assets.
    return env.ASSETS.fetch(request);
}

export default {
    async fetch(request, env) {
        try {
            return await handleRequest(request, env);
        } catch (error) {
            console.error("Worker error:", error);
            return new Response("Erro interno ao processar a solicitação.", {
                status: 500,
                headers: { "Cache-Control": "no-store" }
            });
        }
    }
};
