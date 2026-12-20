import React from "react";
import { Link } from "react-router-dom";
import { BLOG_POSTS } from "../data/blogPosts.js";

export default function BlogPage() {
  const posts = BLOG_POSTS;

  return (
    <div style={{ fontFamily: 'var(--dd-font-sans)', color: 'var(--dd-ink)', backgroundColor: 'var(--dd-ivory)', minHeight: '100vh' }}>
      <section style={{ backgroundColor: 'var(--dd-cream)', color: 'var(--dd-ink)', padding: '2rem 1.25rem', textAlign: 'center' }}>
        <h1 style={{ fontSize: 'clamp(2rem,4vw,3rem)', fontWeight: '700', marginBottom: '.65rem', color: 'var(--dd-burgundy-deep)' }}>Dani Declares Insights & Blog</h1>
        <p style={{ fontSize: '1rem', color: 'var(--dd-muted)' }}>Operational insights, property turnover strategies, and business execution tips.</p>
      </section>
      <section style={{ padding: '2rem 1.25rem', maxWidth: '900px', margin: '0 auto' }}>
        {posts.map((p, i) => (
          <div key={i} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2D9D0', borderRadius: '8px', padding: '2rem', marginBottom: '1.5rem' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--dd-burgundy)', fontWeight: '700', marginBottom: '0.5rem' }}>{p.date}</div>
            <h2 style={{ fontSize: '1.4rem', fontWeight: '800', color: '#8B1E2E', marginBottom: '0.5rem' }}>{p.title}</h2>
            <p style={{ color: '#5A4A52', marginBottom: '1rem', fontSize: '0.95rem' }}>{p.desc}</p>
            <Link to={"/blog/" + p.slug} style={{ color: '#8B1E2E', fontWeight: '700', textDecoration: 'none' }}>Read Article &rarr;</Link>
          </div>
        ))}
      </section>
    </div>
  );
}
