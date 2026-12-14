// Chạy trên máy chủ Cloudflare. Mật khẩu và token GitHub không lộ ra trình duyệt.
const json = (d, status = 200) => Response.json(d, { status, headers: { 'cache-control': 'no-store' } });
const hash = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

export async function onRequestPost({ request, env }) {
  const [a, b] = await Promise.all([hash(request.headers.get('x-password') || ''), hash(encodeURIComponent(env.ADMIN_PASSWORD || ''))]);
  if (!env.ADMIN_PASSWORD || a.reduce((r, v, i) => r | (v ^ b[i]), 0)) {
    await new Promise(r => setTimeout(r, 1000));
    return json({ error: 'Sai mật khẩu' }, 401);
  }
  const branch = env.GITHUB_BRANCH || 'main';
  const gh = async (path, body, method) => {
    const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/${path}`, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'bhouse-admin' },
      body: body && JSON.stringify(body)
    });
    if (!r.ok) throw Object.assign(new Error(`GitHub báo lỗi ${r.status}`), { status: r.status });
    return r.json();
  };
  try {
    const q = await request.json();
    if (q.action === 'load') {
      const head = (await gh(`git/ref/heads/${branch}`)).object.sha;
      const file = await gh(`contents/public/products.json?ref=${head}`);
      const bytes = Uint8Array.from(atob(file.content.replace(/\n/g, '')), c => c.charCodeAt(0));
      return json({ head, data: JSON.parse(new TextDecoder().decode(bytes)) });
    }
    if (q.action === 'image') {
      const { sha } = await gh('git/blobs', { content: q.content, encoding: 'base64' });
      return json({ sha });
    }
    if (q.action === 'save') {
      if (!q.data?.shop || !Array.isArray(q.data.categories) || !Array.isArray(q.data.banners)) return json({ error: 'Dữ liệu không hợp lệ' }, 400);
      const tree = (q.images || [])
        .filter(i => /^\/images\/[a-z0-9-]+\.jpg$/.test(i.path))
        .map(i => ({ path: 'public' + i.path, mode: '100644', type: 'blob', sha: i.sha }));
      tree.push({ path: 'public/products.json', mode: '100644', type: 'blob', content: JSON.stringify(q.data, null, 1) });
      const parent = await gh(`git/commits/${q.head}`);
      const t = await gh('git/trees', { base_tree: parent.tree.sha, tree });
      const commit = await gh('git/commits', { message: 'Cập nhật sản phẩm từ trang admin', tree: t.sha, parents: [q.head] });
      await gh(`git/refs/heads/${branch}`, { sha: commit.sha }, 'PATCH');
      return json({ head: commit.sha });
    }
    return json({ error: 'Yêu cầu không hợp lệ' }, 400);
  } catch (e) {
    const conflict = e.status === 422;
    return json({ error: conflict ? 'Dữ liệu trên GitHub đã thay đổi. Hãy tải lại trang rồi sửa lại.' : e.message }, conflict ? 409 : 500);
  }
}
