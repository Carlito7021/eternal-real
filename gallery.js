(() => {
  const account = document.getElementById('account');
  const communityNote = document.getElementById('communityNote');
  const openUpload = document.getElementById('openUpload');
  const uploadDialog = document.getElementById('uploadDialog');
  const uploadForm = document.getElementById('uploadForm');
  const mediaFile = document.getElementById('mediaFile');
  const selectedFile = document.getElementById('selectedFile');
  const formMessage = document.getElementById('formMessage');
  const submitUpload = document.getElementById('submitUpload');
  const uploadProgress = document.getElementById('uploadProgress');
  const galleryGrid = document.getElementById('galleryGrid');
  const postCount = document.getElementById('postCount');
  const loadMore = document.getElementById('loadMore');
  const viewerDialog = document.getElementById('viewerDialog');
  const viewerContent = document.getElementById('viewerContent');
  const viewerCaption = document.getElementById('viewerCaption');
  const toast = document.getElementById('toast');

  const MAX_IMAGE_SIZE = 12 * 1024 * 1024;
  const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']);
  let currentUser = null;
  let activeFilter = 'all';
  let cursor = null;
  let posts = [];
  let loading = false;

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  function escapeText(value) { return String(value ?? ''); }
  function avatarUrl(user) {
    if (user.avatar) {
      const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
      return `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.${ext}?size=64`;
    }
    return `https://cdn.discordapp.com/embed/avatars/${Number(user.id) % 6}.png`;
  }

  function renderAccount(user) {
    account.replaceChildren();
    if (!user) {
      const link = document.createElement('a');
      link.href = '/auth/discord?return_to=%2Fgallery.html';
      link.className = 'discord-login';
      link.textContent = 'LOGIN WITH DISCORD';
      account.append(link);
      return;
    }
    const profile = document.createElement('a');
    profile.className = 'discord-profile';
    profile.href = `https://discord.com/users/${encodeURIComponent(user.id)}`;
    profile.target = '_blank';
    profile.rel = 'noopener noreferrer';
    const avatar = document.createElement('img');
    avatar.className = 'account-avatar';
    avatar.alt = '';
    avatar.src = avatarUrl(user);
    const name = document.createElement('span');
    name.className = 'account-name';
    name.textContent = user.global_name || user.username || 'Discord User';
    profile.append(avatar, name);
    const logout = document.createElement('button');
    logout.className = 'discord-logout';
    logout.type = 'button';
    logout.textContent = 'LOGOUT';
    logout.addEventListener('click', async () => {
      try {
        const response = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
        if (!response.ok) throw new Error();
        window.location.reload();
      } catch { showToast('Could not log out. Please try again.'); }
    });
    account.append(profile, logout);
  }

  async function loadAccount() {
    try {
      const response = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error();
      const data = await response.json();
      currentUser = data.user || null;
    } catch { currentUser = null; }
    renderAccount(currentUser);
    openUpload.disabled = !currentUser;
    communityNote.hidden = Boolean(currentUser);
    if (!currentUser) {
      galleryGrid.innerHTML = '<div class="empty-state"><i class="fa-brands fa-discord"></i><strong>Login required</strong><span>Sign in with Discord to view and share community posts.</span><a class="discord-login" href="/auth/discord?return_to=%2Fgallery.html">LOGIN WITH DISCORD</a></div>';
      postCount.textContent = 'LOGIN REQUIRED';
      return false;
    }
    return true;
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
  }

  function createPostCard(post) {
    const card = document.createElement('article');
    card.className = 'post-card';
    card.dataset.category = post.category;
    const mediaButton = document.createElement('button');
    mediaButton.type = 'button';
    mediaButton.className = 'post-media';
    mediaButton.setAttribute('aria-label', `Open ${post.title}`);
    const mediaUrl = `/api/gallery/file?key=${encodeURIComponent(post.key)}`;
    let media;
    if (post.type.startsWith('video/')) {
      media = document.createElement('video');
      media.src = mediaUrl;
      media.preload = 'metadata';
      media.muted = true;
      media.playsInline = true;
      const play = document.createElement('span');
      play.className = 'media-play';
      play.innerHTML = '<i class="fa-solid fa-play"></i>';
      mediaButton.append(media, play);
    } else {
      media = document.createElement('img');
      media.src = mediaUrl;
      media.alt = post.title;
      media.loading = 'lazy';
      mediaButton.append(media);
    }
    mediaButton.addEventListener('click', () => openViewer(post, mediaUrl));

    const info = document.createElement('div');
    info.className = 'post-info';
    const topline = document.createElement('div');
    topline.className = 'post-topline';
    const category = document.createElement('span');
    category.className = 'post-category';
    category.textContent = post.category;
    const date = document.createElement('time');
    date.className = 'post-date';
    date.dateTime = post.createdAt;
    date.textContent = formatDate(post.createdAt);
    topline.append(category, date);
    const title = document.createElement('h2');
    title.className = 'post-title';
    title.textContent = escapeText(post.title);
    const description = document.createElement('p');
    description.className = 'post-description';
    description.textContent = escapeText(post.description);
    const footer = document.createElement('div');
    footer.className = 'post-footer';
    const author = document.createElement('div');
    author.className = 'post-author';
    const authorAvatar = document.createElement('img');
    authorAvatar.src = post.authorAvatar || `https://cdn.discordapp.com/embed/avatars/${Number(post.authorId) % 6}.png`;
    authorAvatar.alt = '';
    const authorName = document.createElement('span');
    authorName.textContent = post.authorName || 'Discord User';
    author.append(authorAvatar, authorName);
    footer.append(author);
    if (currentUser && post.authorId === currentUser.id) {
      const remove = document.createElement('button');
      remove.className = 'delete-post';
      remove.type = 'button';
      remove.textContent = 'DELETE';
      remove.addEventListener('click', () => deletePost(post.key, card));
      footer.append(remove);
    }
    info.append(topline, title, description, footer);
    card.append(mediaButton, info);
    return card;
  }

  function renderPosts() {
    galleryGrid.replaceChildren();
    const filtered = activeFilter === 'all' ? posts : posts.filter(post => activeFilter === 'videos' ? post.type.startsWith('video/') : post.category === activeFilter);
    postCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'POST' : 'POSTS'}`;
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML = '<i class="fa-regular fa-images"></i><strong>No posts here yet</strong><span>Be the first to share something with the community.</span>';
      galleryGrid.append(empty);
      return;
    }
    filtered.forEach(post => galleryGrid.append(createPostCard(post)));
  }

  async function loadPosts(reset = false) {
    if (loading || !currentUser) return;
    loading = true;
    if (reset) { cursor = null; posts = []; galleryGrid.innerHTML = '<div class="loading-state"><span class="spinner"></span> Loading community posts...</div>'; }
    try {
      const params = new URLSearchParams({ limit: '18' });
      if (cursor) params.set('cursor', cursor);
      const response = await fetch(`/api/gallery?${params}`, { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 401) { window.location.href = '/auth/discord?return_to=%2Fgallery.html'; return; }
      if (!response.ok) throw new Error('Could not load gallery');
      const data = await response.json();
      posts = posts.concat(data.posts || []);
      cursor = data.cursor || null;
      renderPosts();
      loadMore.hidden = !cursor;
    } catch (error) {
      galleryGrid.innerHTML = '<div class="empty-state"><strong>Unable to load the gallery</strong><span>Please refresh the page and try again.</span></div>';
    } finally { loading = false; }
  }

  async function deletePost(key, card) {
    if (!confirm('Delete this post? This cannot be undone.')) return;
    try {
      const response = await fetch('/api/gallery/delete', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not delete post');
      posts = posts.filter(post => post.key !== key);
      card.remove();
      renderPosts();
      showToast('Post deleted.');
    } catch (error) { showToast(error.message); }
  }

  function openViewer(post, url) {
    viewerContent.replaceChildren();
    const media = document.createElement(post.type.startsWith('video/') ? 'video' : 'img');
    media.src = url;
    if (media.tagName === 'VIDEO') { media.controls = true; media.autoplay = true; media.playsInline = true; }
    else media.alt = post.title;
    viewerContent.append(media);
    viewerCaption.textContent = post.description ? `${post.title} — ${post.description}` : post.title;
    viewerDialog.showModal();
  }

  openUpload.addEventListener('click', () => { if (currentUser) uploadDialog.showModal(); });
  document.getElementById('closeUpload').addEventListener('click', () => uploadDialog.close());
  document.getElementById('cancelUpload').addEventListener('click', () => uploadDialog.close());
  document.getElementById('closeViewer').addEventListener('click', () => { viewerDialog.close(); viewerContent.replaceChildren(); });
  viewerDialog.addEventListener('click', event => { if (event.target === viewerDialog) { viewerDialog.close(); viewerContent.replaceChildren(); } });
  uploadDialog.addEventListener('click', event => { if (event.target === uploadDialog) uploadDialog.close(); });

  function checkFile(file) {
    if (!file) return 'Choose a file first.';
    if (!allowedTypes.has(file.type)) return 'Unsupported file type. Choose JPG, PNG, WEBP, GIF, MP4, WEBM or MOV.';
    const isVideo = file.type.startsWith('video/');
    if (file.size > (isVideo ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE)) return isVideo ? 'Videos must be 50 MB or smaller.' : 'Images must be 12 MB or smaller.';
    return '';
  }
  mediaFile.addEventListener('change', () => {
    const file = mediaFile.files[0];
    const error = file ? checkFile(file) : '';
    selectedFile.hidden = !file;
    selectedFile.textContent = file ? `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MB` : '';
    formMessage.textContent = error;
    if (error) mediaFile.value = '';
  });
  const dropZone = document.getElementById('dropZone');
  ['dragenter', 'dragover'].forEach(name => dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach(name => dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.remove('dragover'); }));
  dropZone.addEventListener('drop', event => {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    const transfer = new DataTransfer(); transfer.items.add(file); mediaFile.files = transfer.files; mediaFile.dispatchEvent(new Event('change'));
  });

  uploadForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!currentUser) { window.location.href = '/auth/discord?return_to=%2Fgallery.html'; return; }
    const file = mediaFile.files[0];
    const error = checkFile(file);
    if (error) { formMessage.textContent = error; return; }
    const formData = new FormData(uploadForm);
    submitUpload.disabled = true;
    uploadProgress.hidden = false;
    formMessage.className = 'form-message';
    formMessage.textContent = 'Uploading your post...';
    try {
      const response = await fetch('/api/gallery/upload', { method: 'POST', credentials: 'same-origin', body: formData });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) { window.location.href = '/auth/discord?return_to=%2Fgallery.html'; return; }
      if (!response.ok) throw new Error(data.error || 'Upload failed. Please try again.');
      const newPost = data.post;
      posts.unshift(newPost);
      activeFilter = 'all';
      document.querySelectorAll('.filter').forEach(button => button.classList.toggle('active', button.dataset.filter === 'all'));
      renderPosts();
      uploadForm.reset();
      selectedFile.hidden = true;
      uploadDialog.close();
      showToast('Your post is now live!');
    } catch (error) {
      formMessage.textContent = error.message;
    } finally {
      submitUpload.disabled = false;
      uploadProgress.hidden = true;
    }
  });

  document.querySelectorAll('.filter').forEach(button => button.addEventListener('click', () => {
    activeFilter = button.dataset.filter;
    document.querySelectorAll('.filter').forEach(item => item.classList.toggle('active', item === button));
    renderPosts();
  }));
  loadMore.addEventListener('click', () => loadPosts(false));

  (async () => { if (await loadAccount()) await loadPosts(true); })();
})();
