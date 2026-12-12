import React from 'react';
import { siteConfig } from '../data/siteConfig';

export default function DirectInquiryLinks() {
  return (
    <div className="mt-3 space-y-2 text-sm leading-relaxed">
      <p>You can still contact DANI directly to describe your needs. No booking or quote is confirmed until we review the request.</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <a className="font-bold underline underline-offset-2" href={'mailto:' + siteConfig.emails.admin + '?subject=' + encodeURIComponent('Service inquiry - DANI DECLARES')}>Email {siteConfig.emails.admin}</a>
        <a className="font-bold underline underline-offset-2" href={'mailto:' + siteConfig.emails.vendor + '?subject=' + encodeURIComponent('Business or property inquiry - DANI DECLARES')}>Business and property inquiries</a>
        <a className="font-bold underline underline-offset-2" href={'tel:' + siteConfig.phoneNumbers.public.tel}>Call {siteConfig.phoneNumbers.public.display}</a>
      </div>
      <p className="text-xs">Email opens a draft; send it from your email app. Please do not include payment details or confidential documents in your first message.</p>
    </div>
  );
}