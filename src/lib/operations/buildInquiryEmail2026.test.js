import {buildInquiryEmail} from './buildInquiryEmail2026';
const form={details:'Listing prep & field support',requestedDate:'2027-01-05',requestedTime:'09:00',name:'PRIVATE NAME',email:'private@example.com',phone:'555-0101',locationAddress:'PRIVATE STREET',budgetRange:'99999',serviceId:'PRIVATE SKU'};
test('commercial draft retains inquiry, not private form fields or an appointment promise',()=>{
 const href=buildInquiryEmail({form,customerType:'Real Estate Professional / Brokerage',recipient:'vendors@danideclares.com'});
 expect(href.startsWith('mailto:vendors@danideclares.com?')).toBe(true);
 const decoded=decodeURIComponent(href);
 expect(decoded).toContain('Listing prep & field support');
 expect(decoded).toContain('2027-01-05 09:00');
 expect(decoded).toContain('not reserved');
 for(const value of ['PRIVATE NAME','private@example.com','555-0101','PRIVATE STREET','99999','PRIVATE SKU'])expect(decoded).not.toContain(value);
});
test('uncertain receipt requests checking rather than duplicate submission',()=>{
 const href=buildInquiryEmail({form:{},customerType:'Resident / Household',recipient:'admin@danideclares.com',receiptUnconfirmed:true});
 const decoded=decodeURIComponent(href);
 expect(decoded).toContain('Please check whether it was received before creating a new one');
 expect(decoded).toContain('Flexible');
});
