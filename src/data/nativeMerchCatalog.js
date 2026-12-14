// Existing repository-owned design images, visually matched to descriptions.
// Inquiry examples only: neither a publication approval nor inventory/price authority.
export const MERCH_EXAMPLES = [
 {id:'custom-tee',title:'Custom T-shirt',category:'Apparel',image:'/images/products/10102147458935264058_2.jpg',description:'Start with a blank shirt and discuss your own artwork, colors, sizes and quantity.'},
 {id:'make-it-official',title:'I Make It Official T-shirt',category:'Apparel',image:'/images/products/10316170890987640801_2048.jpg',description:'A previous apparel design example with officiant and family-themed lettering.'},
 {id:'dad-love',title:'Dad Love T-shirt',category:'Apparel',image:'/images/products/106181096792945453.jpg',description:'A previous family-themed apparel design example.'},
 {id:'real-mvp-towel',title:'The Real MVP Towel',category:'Gifts & accessories',image:'/images/products/10363092619905953242_2048.jpg',description:'A previous towel design example with gold lettering.'},
 {id:'coach-counselor-dad',title:'Coach, Counselor, Officiant, Dad Mat',category:'Gifts & accessories',image:'/images/products/1065(1).jpg',description:'A previous rectangular mat design example.'},
 {id:'lettered-glass-mug',title:'Lettered Glass Mug',category:'Drinkware',image:'/images/products/1074654359155.jpg',description:'A previous glass mug design example. Ask about your preferred lettering.'}
];
export const MERCH_TOPICS = [
 {id:'apparel',title:'Custom apparel',category:'Apparel',description:'Shirts, hoodies, team apparel and personalized designs.',example:'custom-tee'},
 {id:'drinkware',title:'Drinkware & gifts',category:'Drinkware',description:'Mugs, tumblers, gifts and other personalized items.',example:'lettered-glass-mug'},
 {id:'accessories',title:'Accessories & home gifts',category:'Gifts & accessories',description:'Towels, desk accessories and family-themed gifts.',example:'real-mvp-towel'},
 {id:'print',title:'Print, labels & signage',category:'Print & branding',description:'Stickers, labels, banners, packaging and event materials.'},
 {id:'nfc',title:'NFC & branded contact tools',category:'Print & branding',description:'Smart contact cards, QR-enabled displays and review stands.'},
 {id:'digital',title:'Digital planners & resources',category:'Digital resources',description:'Ask about household or business planning resources. Availability and delivery are confirmed before purchase.'}
];
export const findMerchItem=id=>MERCH_EXAMPLES.find(p=>p.id===id)||MERCH_TOPICS.find(p=>p.id===id);
export const merchRequestPath=(id,quantity=1)=>{
 const item=findMerchItem(id);
 if(!item)return '/request-service';
 const n=Number(quantity);
 const qty=Number.isInteger(n)&&n>=1&&n<=10000?n:1;
 return '/request-service?'+new URLSearchParams({merch:item.id,quantity:String(qty)}).toString();
};
export function merchRequestDetails(params){
 const item=findMerchItem(params.get('merch'));
 if(!item)return '';
 const n=Number(params.get('quantity'));
 const qty=Number.isInteger(n)&&n>=1&&n<=10000?n:1;
 return 'Merchandise inquiry: '+item.title+'\nQuantity: '+qty+'\nPreferred design, colors, sizes, deadline and delivery needs: ';
}
