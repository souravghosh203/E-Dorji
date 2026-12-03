import React, { useEffect, useMemo, useState } from 'react';
import demoPosts from './data/ready-made-demos.json';
import PostReviews from './PostReviews.jsx';
import { notifyReadyMadeChanged, onReadyMadeChanged } from './ready-made-events.js';
import './ready-made.css';

const taka = amount => `\u09F3${Number(amount || 0).toLocaleString('en-BD')}`;
const categories = ['All', 'Borka', 'Saree', 'Lungi', 'Panjabi', 'Girls’ dress', 'Other'];
const colors = ['#7a263f', '#254f69', '#9a704b', '#68764e', '#7c668e', '#c65c48'];
const sampleFeedback = [
  { rating: 5, text: 'The finishing looks neat and the style is beautiful.' },
  { rating: 4, text: 'Comfortable to wear, and the details came out nicely.' },
  { rating: 5, text: 'Lovely design and good value for the listed price.' },
  { rating: 3, text: 'The sleeve length needed a small adjustment.' },
  { rating: 4, text: 'The stitching looks strong and the fit is comfortable.' },
  { rating: 2, text: 'The fabric felt lighter than I expected.' },
  { rating: 5, text: 'The colour and finishing look great together.' },
  { rating: 3, text: 'The fit was good after one alteration.' },
  { rating: 1, text: 'The final fit needed more changes than expected.' },
  { rating: 4, text: 'A graceful style with tidy stitching.' },
  { rating: 2, text: 'The colour looked different in daylight.' },
  { rating: 5, text: 'Very happy with the design and overall finish.' },
];
const sampleReviewsFor = item => sampleFeedback.map((review, index) => ({ ...review, id: `sample-${item.id}-${index + 1}`, name: `Demo customer ${String(index + 1).padStart(2, '0')}` }));

function GarmentPreview({ item, color }) {
  const category = String(item.category || '').toLowerCase();
  const garment = category.includes('saree') ? 'M111 92h90l35 157q-45 20-83 0z' : category.includes('lungi') ? 'M116 112h76l14 138q-46 20-91 0z' : category.includes('blouse') ? 'M107 83l23-15q20 17 40 0l25 15 28 32-20 16-18-14v92h-75v-92l-18 14-20-16z' : category.includes('borka') ? 'M100 82l29-16q21 18 42 0l29 16 27 34-18 16-18-14v137q-40 15-80 0V118l-18 14-18-16z' : 'M101 82l29-16q21 18 42 0l29 16 27 34-18 16-18-14v137q-40 15-80 0V118l-18 14-18-16z';
  return <svg className="ready-garment-art" viewBox="0 0 300 290" role="img" aria-label={`${item.title} illustration`}>
    <defs><linearGradient id={`fabric-${item.id}`} x1="0" y1="0" x2="1" y2="1"><stop stopColor={color}/><stop offset="1" stopColor="#e3c28a" stopOpacity=".8"/></linearGradient></defs>
    <path d="M0 0h300v290H0z" fill="#f4eee7"/><path d={garment} fill={`url(#fabric-${item.id})`} stroke="#4b1a2e" strokeWidth="4"/>
    <path d="M131 69q19 22 38 0M150 96v116" fill="none" stroke="#f6e7c8" strokeWidth="5"/><path d="M113 221q37 15 74 0" fill="none" stroke="#f6e7c8" strokeWidth="3" strokeDasharray="4 6"/><path d="M36 252q114 25 228 0" fill="none" stroke="#d8c7b6" strokeWidth="2"/>
  </svg>;
}
export function ReadyMadeCard({ item, onHire, language = 'en' }) {
  const [dialogMode, setDialogMode] = useState('');
  const bn = language === 'bn';
  const tailorName = item.tailor?.name || item.tailorName || item.tailor || 'E-Dorji tailor';
  const tailorSlug = item.tailor?.slug || item.tailorSlug || item.slug || '';
  const categoryBn = { Borka: 'বোরকা', Saree: 'শাড়ি', Lungi: 'লুঙ্গি', Panjabi: 'পাঞ্জাবি', 'Girls’ dress': 'মেয়েদের পোশাক', Other: 'অন্যান্য' }[item.category] || item.category;
  const previewColor = item.previewColor || colors[(String(item.id).length + String(item.title).length) % colors.length];
  const cardItem = { ...item, previewColor };
  return <>
    <article className="ready-card">
      <button type="button" className="ready-photo" onClick={() => setDialogMode('details')} aria-label={`View details for ${item.title}`}>
        {item.imageUrl || item.image ? <img src={item.imageUrl || item.image} alt={item.title} loading="lazy" onError={event => { event.currentTarget.dataset.failed = 'true'; }}/> : <GarmentPreview item={cardItem} color={previewColor}/>}
        <span className="ready-category">{bn ? categoryBn : item.category}</span>
        {item.demo && <span className="ready-demo-badge">E-Dorji demo</span>}
      </button>
      <div className="ready-copy">
        <div className="ready-title-row"><h3>{item.title}</h3><strong>{taka(item.price)}</strong></div>
        <p>{item.description}</p>
        <div className="ready-meta"><span>◷ {item.time || item.days || (bn ? 'দর্জির সঙ্গে সময় ঠিক করুন' : 'Made to order')}</span></div>
        <div className="ready-maker"><span className="ready-avatar">{String(tailorName).slice(0, 1)}</span><a href={`tailor-profile.html?tailor=${encodeURIComponent(tailorSlug)}`}>{tailorName} <span className="tailor-blue-tick" title="Verified tailor" aria-label="Verified tailor">✓</span> <small>{bn ? 'প্রোফাইল দেখুন' : 'View profile'} ↗</small></a></div>
        <div className="ready-card-actions"><button type="button" className="ready-details-button" onClick={() => setDialogMode('details')}>{bn ? 'বিস্তারিত ও রিভিউ' : 'Details & reviews'}</button><button type="button" className="ready-hire-button" onClick={() => onHire(item, tailorName)}>{bn ? 'দর্জি নিয়োগ' : 'Hire tailor'}</button></div>
      </div>
    </article>
    {dialogMode && <ReadyMadeDialog item={cardItem} onClose={() => setDialogMode('')}/>}
  </>;
}

function ReadyMadeDialog({ item, onClose }) {
  const sampleReviews = sampleReviewsFor(item);
  const tailorName = item.tailor?.name || item.tailorName || item.tailor || 'E-Dorji tailor';
  const tailorSlug = item.tailor?.slug || item.tailorSlug || item.slug || '';
  useEffect(() => {
    const keydown = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [item.id]);

  return <div className="ready-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="ready-dialog" role="dialog" aria-modal="true" aria-labelledby={`ready-dialog-title-${item.id}`}>
      <button className="ready-dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
      <header className="ready-dialog-heading"><span className="ready-kicker">{item.category} · {taka(item.price)}</span><h2 id={`ready-dialog-title-${item.id}`}>{item.title}</h2></header>
      <div className="ready-detail-layout">
        <div className="ready-detail-main">
          <div className="ready-detail-art">{item.imageUrl || item.image ? <img src={item.imageUrl || item.image} alt={item.title}/> : <GarmentPreview item={item} color={item.previewColor}/>}</div>
          <dl className="ready-detail-facts"><div><dt>Category</dt><dd>{item.category}</dd></div><div><dt>Price</dt><dd>{taka(item.price)}</dd></div><div><dt>Making time</dt><dd>{item.time || item.days || 'Confirm with tailor'}</dd></div><div><dt>Tailor</dt><dd><a className="ready-detail-tailor-link" href={`tailor-profile.html?tailor=${encodeURIComponent(tailorSlug)}`}>{tailorName} <span className="tailor-blue-tick" title="Verified tailor" aria-label="Verified tailor">✓</span></a></dd></div></dl>
          <p className="ready-detail-description">{item.description}</p>
        </div>
        <PostReviews type="ready-made" postId={item.id} sampleReviews={sampleReviews}/>
      </div>
    </section>
  </div>;
}
export default function ReadyMade({ onHire }) {
  const [items, setItems] = useState([]);
  const [category, setCategory] = useState('All');
  const [loading, setLoading] = useState(true);
  const [language, setLanguage] = useState(document.documentElement.lang === 'bn' ? 'bn' : 'en');
  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/ready-made').then(response => response.ok ? response.json() : { items: [] }).then(result => { if (alive) { setItems(result.items || []); setLoading(false); } }).catch(() => { if (alive) setLoading(false); });
    load(); const timer = window.setInterval(load, 5000);
    const unsubscribe = onReadyMadeChanged(load);
    return () => { alive = false; window.clearInterval(timer); unsubscribe(); };
  }, []);
  useEffect(() => { const sync = event => setLanguage(event.detail === 'bn' ? 'bn' : 'en'); window.addEventListener('e-dorji-language', sync); return () => window.removeEventListener('e-dorji-language', sync); }, []);
  const all = useMemo(() => [...items.map(item => ({ ...item, demo: false })), ...demoPosts.map(item => ({ ...item, demo: true, imageUrl: '' }))], [items]);
  const filtered = category === 'All' ? all : all.filter(item => item.category === category);
  const bn = language === 'bn';
  return <section className="ready-market dash-panel full" aria-labelledby="ready-market-title">
    <header className="ready-heading"><div><span className="ready-kicker">{bn ? 'দর্জির তৈরি পোশাক' : 'READY TO WEAR · MADE IN BANGLADESH'}</span><h2 id="ready-market-title">{bn ? 'রেডিমেড পোশাক' : 'Ready-made dress'}</h2><p>{bn ? 'দর্জিদের পোশাক দেখুন, দাম জানুন এবং সরাসরি দর্জিকে কাজের অনুরোধ পাঠান।' : 'Browse complete tailor listings, see the details, try a style preview, and share feedback.'}</p></div><span className="ready-total">{all.length} {bn ? 'টি পোশাক' : 'pieces'}</span></header>
    <div className="ready-filter" role="group" aria-label={bn ? 'পোশাকের ধরন বাছুন' : 'Filter clothing category'}>{categories.map((item, index) => <button type="button" key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{bn ? ['সব', 'বোরকা', 'শাড়ি', 'লুঙ্গি', 'পাঞ্জাবি', 'মেয়েদের পোশাক', 'অন্যান্য'][index] : item}</button>)}</div>
    <p className="ready-notice">{bn ? 'ডেমো পোশাকগুলো উদাহরণ; লাইভ পোস্ট দর্জিরা তাদের প্রোফাইল থেকে যোগ করেন।' : 'Demo listings use E-Dorji illustrations. Live posts and prices are supplied by the listed tailor.'}</p>
    {loading && <p className="ready-state">{bn ? 'পোশাক লোড হচ্ছে…' : 'Loading ready-to-wear…'}</p>}
    {!loading && <div className="ready-grid">{filtered.map(item => <ReadyMadeCard key={item.id} item={item} onHire={onHire} language={language}/>)}</div>}
  </section>;
}

export function TailorReadyMadeManager({ products, onRefresh, onNotice }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function addProduct(event) {
    event.preventDefault(); setError(''); setSaving(true);
    const form = event.currentTarget, data = new FormData(form), file = data.get('photo');
    if (!(file instanceof File) || !file.size) { setSaving(false); return setError('Choose a product photo.'); }
    if (file.size > 3 * 1024 * 1024) { setSaving(false); return setError('Use an image smaller than 3 MB.'); }
    const imageData = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
    try {
      const response = await fetch('/api/tailor/ready-made', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: data.get('title'), category: data.get('category'), description: data.get('description'), price: data.get('price'), time: data.get('time'), imageData }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not add this listing.');
      form.reset(); notifyReadyMadeChanged(); await onRefresh(); onNotice('Your product is now listed for customers.');
    } catch (reason) { setError(reason.message); } finally { setSaving(false); }
  }
  async function removeProduct(id) {
    if (!window.confirm('Remove this item from the ready-made catalog?')) return;
    try { const response = await fetch(`/api/tailor/ready-made/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' }); const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not remove this listing.'); notifyReadyMadeChanged(); await onRefresh(); onNotice('Your product was removed from customer listings.'); }
    catch (reason) { setError(reason.message); }
  }
  return <section className="dash-panel full tailor-ready-manager"><div className="dash-panel-head"><div><h2>Add a product</h2><p>Add a photo, price, category, making time, and description. Published products appear in Ready-made dress and on your tailor profile as soon as your approved tailor account is active.</p></div><span className="ready-manager-count">{products.length} listed</span></div>
    {error && <p className="featured-admin-error" role="alert">{error}</p>}
    <form className="ready-product-form" onSubmit={addProduct}><h3>Product details</h3><div className="ready-form-grid"><label>Product name<input name="title" required maxLength="120" placeholder="e.g. Teal Jamdani saree"/></label><label>Category<select name="category" required defaultValue=""><option value="" disabled>Choose a category</option>{categories.slice(1).map(category => <option key={category}>{category}</option>)}</select></label><label>Price in BDT<input name="price" type="number" min="1" max="10000000" required placeholder="8500"/></label><label>Ready or making time<input name="time" required maxLength="80" placeholder="Ready now · delivery in 2–3 days"/></label><label className="ready-form-wide">Description<textarea name="description" rows="3" required minLength="12" maxLength="1000" placeholder="Fabric, design details, sizes, and care"/></label><label className="ready-form-wide">Product photo (JPG, PNG or WebP, max 3 MB)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required/></label></div><button className="dash-primary" disabled={saving}>{saving ? 'Adding product…' : 'Publish product →'}</button></form>
    <div className="ready-manager-list"><h3>Your products</h3>{products.length ? products.map(item => <article key={item.id}><img src={item.imageUrl} alt=""/><div><b>{item.title}</b><small>{item.category} · {taka(item.price)} · {item.time}</small><p>{item.description}</p></div><button type="button" className="featured-admin-remove" onClick={() => removeProduct(item.id)}>Delete</button></article>) : <p className="featured-admin-empty">You have not added any products yet.</p>}</div>
  </section>;
}
