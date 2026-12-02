import React, { useEffect, useState } from 'react';
import showcase from './data/artisan-showcase.json';
import directory from './data/tailor-directory.json';
import './admin-tailor-moderation.css';

const request = async (path, options = {}) => {
  const response = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json', ...(options.headers || {}) }, ...options });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
};

const taka = value => `৳${Number(value || 0).toLocaleString('en-BD')}`;
const demoProfiles = [...new Map([...showcase, ...directory].map(profile => [profile.slug, {
  id: `showcase-${profile.slug}`,
  name: profile.name.en,
  email: '',
  phone: '',
  city: profile.city.en,
  shop_name: profile.shop.en,
  biography: profile.bio.en,
  services: profile.crafts.map(craft => craft.name.en),
  portfolio: [],
  availability: profile.hours.en,
  public: true,
  verification: 'showcase',
  tailorSuspended: false,
  application_status: 'SHOWCASE',
  demoProfile: true,
  demoWork: profile.crafts,
}])).values()];
const normalizeName = name => String(name || '').trim().toLowerCase();

export default function AdminTailorModeration({ onNotice }) {
  const [profiles, setProfiles] = useState([]);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState('');
  const [error, setError] = useState('');

  async function reload() {
    setLoading(true);
    try {
      const [profileResult, postResult] = await Promise.all([request('/api/admin/tailor-profiles'), request('/api/admin/ready-made')]);
      const registered = profileResult.profiles || [];
      const registeredNames = new Set(registered.map(profile => normalizeName(profile.name)));
      const merged = registered.map(profile => {
        const sample = demoProfiles.find(item => normalizeName(item.name) === normalizeName(profile.name));
        return sample ? { ...sample, ...profile, demoProfile: false, demoWork: sample.demoWork } : profile;
      });
      setProfiles([...merged, ...demoProfiles.filter(profile => !registeredNames.has(normalizeName(profile.name)))]);
      setPosts(postResult.items || []);
      setError('');
    } catch (issue) { setError(issue.message); }
    finally { setLoading(false); }
  }

  useEffect(() => { reload(); }, []);

  async function removePost(post) {
    if (!window.confirm(`Delete “${post.title}” posted by ${post.tailor.name}? This removes it from the clothing catalog.`)) return;
    setDeleting(post.id);
    setError('');
    try {
      await request(`/api/admin/ready-made/${encodeURIComponent(post.id)}`, { method: 'DELETE' });
      setPosts(current => current.filter(item => item.id !== post.id));
      onNotice(`Removed “${post.title}” from the clothing catalog.`);
    } catch (issue) { setError(issue.message); }
    finally { setDeleting(''); }
  }

  return <section className="dash-panel full admin-tailor-moderation">
    <div className="dash-panel-head"><div><h2>All tailors <span className="admin-tailor-total">{profiles.length}</span></h2><p>Browse every customer-visible tailor profile and registered tailor account, including pending and rejected applications, and moderate their clothing posts.</p></div><button className="dash-secondary" type="button" onClick={reload} disabled={loading}>Refresh</button></div>
    {error && <p className="admin-tailor-error" role="alert">{error}</p>}
    {loading ? <p className="admin-tailor-empty">Loading tailor list…</p> : profiles.length ? <div className="admin-tailor-list">{profiles.map(profile => {
      const items = posts.filter(post => post.tailor.id === profile.id);
      const workItems = [
        ...(profile.demoWork || []).map(craft => ({ id: `sample-${craft.id}`, title: craft.name.en, category: craft.kind, description: craft.description.en, price: craft.price, time: craft.days.en, imageUrl: craft.imageUrl, sample: true })),
        ...items.map(item => ({ ...item, sample: false })),
      ];
      return <article className="admin-tailor-card" key={profile.id}>
        <header><span className="dash-user-avatar">{(profile.name || 'T').slice(0, 1).toUpperCase()}</span><div><h3>{profile.name}</h3><p>{profile.shop_name || 'No shop name'} · {profile.city || 'City not set'}</p><small>{profile.demoProfile ? 'Customer-visible showcase profile' : `${profile.email} · Application: ${profile.application_status?.replaceAll('_', ' ') || 'No application'}`}</small></div><span className={`admin-tailor-visibility ${profile.public && (profile.verification === 'verified' || profile.demoProfile) && !profile.tailorSuspended ? 'visible' : ''}`}>{profile.tailorSuspended ? 'Suspended' : profile.public ? 'Public' : 'Private'}</span></header>
        <details className="admin-tailor-profile-details"><summary>Browse tailor profile</summary><div className="admin-tailor-profile-body">
          <p>{profile.biography || 'No biography provided.'}</p>
          <dl><div><dt>Services</dt><dd>{profile.services?.length ? profile.services.join(', ') : 'None listed'}</dd></div><div><dt>Availability</dt><dd>{profile.availability || 'Not specified'}</dd></div><div><dt>Verification</dt><dd>{profile.verification || 'Pending'}</dd></div><div><dt>Phone</dt><dd>{profile.phone || 'Not provided'}</dd></div></dl>
          {profile.portfolio?.length > 0 && <div className="admin-tailor-links"><b>Portfolio</b>{profile.portfolio.map((link, index) => <a href={link} target="_blank" rel="noreferrer" key={`${link}-${index}`}>{link}</a>)}</div>}
        </div></details>
        <div className="admin-tailor-posts"><div className="admin-tailor-posts-heading"><h4>Work & clothing posts</h4><span>{workItems.length}</span></div>
          {workItems.length ? workItems.map(post => <article className="admin-tailor-post" key={post.id}>{post.imageUrl ? <img src={post.imageUrl} alt="" loading="lazy"/> : <span className="admin-tailor-art-placeholder" aria-hidden="true">✂</span>}<div><b>{post.title}</b><small>{post.category} · {taka(post.price)} · {post.time}</small><p>{post.description}</p></div>{!post.sample && <button className="featured-admin-remove" type="button" disabled={deleting === post.id} onClick={() => removePost(post)}>{deleting === post.id ? 'Deleting…' : 'Delete post'}</button>}</article>) : <p className="admin-tailor-empty">No work or clothing posts are available.</p>}
        </div>
      </article>;
    })}</div> : <p className="admin-tailor-empty">No tailor accounts or applications are available.</p>}
  </section>;
}
