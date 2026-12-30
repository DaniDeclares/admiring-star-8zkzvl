import fs from 'fs';
import path from 'path';

describe('public request front door regressions',()=>{
 const source=fs.readFileSync(path.join(__dirname,'RequestServicePage.jsx'),'utf8');
 test('routing helper remains optional; loading and unverified linked requests block submit',()=>{
  expect(source).toContain('(optional)');
  expect(source).toContain('disabled={loading||loadingCatalog||blockedLinkedRequest}');
  expect(source).toContain('if(loading||loadingCatalog||blockedLinkedRequest)return;');
  expect(source).not.toContain('activeFrontDoors.length>0&&!form.frontDoorCode');
 });

 test('household mode does not render an organization field',()=>{
  expect(source).toContain('form.channelType!==OPERATIONS_CHANNELS.B2C');
  expect(source).toContain("organizationName:value===OPERATIONS_CHANNELS.B2C?'':f.organizationName");
 });

 test('needs-based intake does not require a preselected service',()=>{
  expect(source).toContain('pricingServiceId:authoritativeServiceId');
  expect(source).toContain("'General service request'");
  expect(source).toContain('if(form.serviceId&&form.frontDoorCode)');
  expect(source).toContain('const authoritativeServiceId=commercial?.success?form.serviceId:null');
 });

 test('customer UI does not expose internal routing language',()=>{
  expect(source).not.toContain('Starting point: {form.frontDoorCode}');
  expect(source).not.toContain('solution starting point, not a product or package');
 });
});

describe('CH01 service-specific requests start from the governed front door',()=>{
 const source=fs.readFileSync(path.join(__dirname,'RequestServicePage.jsx'),'utf8');
 test('a selected resident service fills the front door its adjudication names',()=>{
  expect(source).toContain('selected?.ch01FrontDoorCode');
  expect(source).toContain('f.frontDoorCode?f:{...f,frontDoorCode:door}');
 });
 test('the selected service id always reaches the server CH01 gate, even when verification fails',()=>{
  // The whole form (including serviceId) is spread first; attribution rides alongside it.
  expect(source).toContain('body:JSON.stringify({...form,marketingAttribution,serviceType:');
  expect(source).not.toContain('OPERATIONS_CHANNELS.B2C?authoritativeServiceId:form.serviceId');
 });
});
