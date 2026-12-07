// Shared by every public inquiry form, its API, and the lead record.
export const INQUIRY_SERVICES=['Roofing','Windows/Doors','Siding','Bathroom Remodeling','Kitchen Remodeling','Floors','Gutters','ADU','Addition','Skylight','Painting','General Contracting','Not sure – need consultation'];
export const INQUIRY_CHOICES={
 preferredContact:['Phone','Email','Text message','No preference'],
 projectTimeline:['As soon as possible','Within 1 month','1–3 months','3–6 months','More than 6 months','Just researching'],
 budgetRange:['Under $5,000','$5,000–$15,000','$15,000–$30,000','$30,000–$50,000','$50,000–$100,000','Over $100,000','Not sure yet'],
 propertyType:['Single-family home','Townhouse','Condominium','Multi-family property','Commercial property','Other'],
 propertyOwnership:['I own the property','I am an authorized decision-maker','I rent the property','Other'],
};
export const INQUIRY_DETAIL_LIMITS={service:120,city:120,state:80,postalCode:20,preferredContact:80,bestContactTime:160,projectTimeline:80,budgetRange:80,propertyType:80,propertyOwnership:80,utmSource:200,utmMedium:200,utmCampaign:300,utmContent:300,utmTerm:300,landingPage:1200,referrerHost:255};
export const INQUIRY_DETAIL_KEYS=Object.keys(INQUIRY_DETAIL_LIMITS);
export function normalizeInquiryDetails(input={}) {return Object.fromEntries(Object.entries(INQUIRY_DETAIL_LIMITS).map(([key,max])=>[key,typeof input[key]==='string'?input[key].trim().slice(0,max):'']));}
export function inquiryAddressFields(details={},street='') {
 const locality=[details.city,[details.state,details.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
 return {cityZip:locality,fullAddress:[street,locality].filter(Boolean).join(', ')};
}
