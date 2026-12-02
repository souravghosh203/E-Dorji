import React, { useEffect, useState } from 'react';
import './post-reviews.css';

export function PostReviewDetails({ type, postId, title, children, buttonLabel = 'Details & reviews' }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  return <>
    <button className="post-details-trigger" type="button" onClick={() => setOpen(true)}>{buttonLabel}</button>
    {open && <div className="post-details-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="post-details-dialog" role="dialog" aria-modal="true" aria-label={`${title} details and reviews`}>
        <button className="post-details-close" type="button" onClick={() => setOpen(false)} aria-label="Close">×</button>
        <h2 className="post-details-title">{title}</h2>
        <div className="post-details-layout"><div className="post-details-content">{children}</div><PostReviews type={type} postId={postId} title="Customer reviews"/></div>
      </section>
    </div>}
  </>;
}

export default function PostReviews({ type, postId, title = 'Customer reviews', sampleReviews = [] }) {
  const [reviews, setReviews] = useState([]);
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const endpoint = type === 'ready-made'
    ? `/api/ready-made/${encodeURIComponent(postId)}/reviews`
    : `/api/post-reviews/${encodeURIComponent(type)}/${encodeURIComponent(postId)}`;
  const average = reviews.length ? (reviews.reduce((sum, review) => sum + Number(review.rating), 0) / reviews.length).toFixed(1) : '—';

  async function loadReviews() {
    setLoading(true);
    try {
      const response = await fetch(endpoint);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load reviews.');
      setReviews(result.reviews || []);
      setError('');
    } catch (reason) { setError(reason.message); }
    finally { setLoading(false); }
  }

  useEffect(() => { loadReviews(); }, [endpoint]);

  async function submitReview(event) {
    event.preventDefault();
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rating, feedback }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not send your feedback.');
      setFeedback('');
      setReviews(result.reviews || []);
    } catch (reason) { setError(reason.message); }
  }

  return <section className="post-reviews" aria-label={`${title} reviews`}>
    <div className="post-reviews-heading"><div><span className="post-reviews-kicker">CUSTOMER FEEDBACK</span><h3>{title} <small>★ {average} · {reviews.length}</small></h3></div><button type="button" onClick={loadReviews} disabled={loading}>Refresh</button></div>
    <form className="post-review-form" onSubmit={submitReview}><label>Rating<select value={rating} onChange={event => setRating(Number(event.target.value))}>{[5, 4, 3, 2, 1].map(value => <option key={value} value={value}>{value} star{value === 1 ? '' : 's'}</option>)}</select></label><label>Your feedback<textarea value={feedback} onChange={event => setFeedback(event.target.value)} required minLength="3" maxLength="1000" rows="3" placeholder="Share what you think about this tailor or piece."/></label>{error && <p className="post-review-error" role="alert">{error} {error.toLowerCase().includes('log in') && <a href="login.html">Log in</a>}</p>}<button type="submit">Send review</button></form>
    {loading ? <p>Loading feedback…</p> : reviews.length ? <div className="post-review-list">{reviews.map(review => <article key={review.id}><div><b>{review.name}</b><span>{'★'.repeat(Number(review.rating))}{'☆'.repeat(5 - Number(review.rating))}</span></div><p>{review.feedback}</p><small>{new Date(review.createdAt).toLocaleDateString()}</small></article>)}</div> : <p className="post-reviews-empty">No reviews yet. Share your experience.</p>}
    {!!sampleReviews.length && <div className="post-sample-reviews"><span className="post-reviews-kicker">SAMPLE REVIEWS · PREVIEW ONLY</span><p>These examples are demo content, not verified customer reviews.</p><div className="post-review-list">{sampleReviews.map(review => <article key={review.id}><div><b>{review.name}</b><span>{'★'.repeat(Number(review.rating))}{'☆'.repeat(5 - Number(review.rating))}</span></div><p>{review.text}</p></article>)}</div></div>}
  </section>;
}
