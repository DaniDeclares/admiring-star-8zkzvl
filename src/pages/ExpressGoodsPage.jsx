import React from 'react';
import { Link } from 'react-router-dom';
import { ShoppingBag, ArrowRight } from 'lucide-react';
import { TopicInquiry } from '../components/InquiryServiceDirectory.jsx';
import './PublicJourney.css';

export default function ExpressGoodsPage() {
  return (
    <div className="dd-j-page py-8 md:py-12">
      <div className="max-w-3xl mx-auto px-4">
        <ShoppingBag className="w-10 h-10 text-[var(--dd-burgundy)] mb-4" />
        <h1 className="text-4xl font-bold text-[var(--dd-burgundy-deep)] mb-4">Express Marketplace & Care Bundles</h1>
        <p className="dd-j-copy">Ask about snack boxes, event refreshment kits, custom merchandise and NFC displays. Product options, availability and pricing require confirmation.</p>
        <div className="dd-j-actions"><TopicInquiry title="Express goods"/><Link to="/shop" className="dd-j-text">
          Browse Shop & Merch <ArrowRight className="ml-2 w-5 h-5" />
        </Link></div>
      </div>
    </div>
  );
}
