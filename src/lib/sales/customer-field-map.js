// Each key is also the extraction schema key and the saved section-evidence key.
export const CUSTOMER_FIELD_MAP = {
  Information: {
    name:'Customer name', additionalContacts:'Other owners, contacts and roles', email:'Primary email', phone:'Primary phone',
    phoneType:'Phone type', otherContacts:'Alternate contact details', contactPreference:'Contact preference',
    organization:'Customer record organization', jobName:'Job name', trades:'Trades', description:'Project description',
    leadSource:'Lead source', assignees:'Assigned staff', labels:'Job labels or government project designation',
    address1:'Job street address', address2:'Job unit or suite', city:'Job city', state:'Job state', postalCode:'Job postal code', country:'Job country',
    mailingSame:'Mailing and job addresses explicitly the same', mailingStreet:'Mailing street address', mailingUnit:'Mailing unit or suite',
    mailingCity:'Mailing city', mailingState:'Mailing state', mailingZip:'Mailing postal code', mailingCountry:'Mailing country',
  },
  Notes:{goals:'Customer goals',expectations:'Customer expectations',access:'Site access and protection',concerns:'Concerns and constraints',other:'Other actionable job facts'},
  Measurements:{dimensions:'Dimensions, units and locations',counts:'Quantities and locations',method:'Measurement method and uncertainty',remeasure:'Measurements still required'},
  Estimates:{alternatives:'Earlier estimates and alternatives',discounts:'Discounts and allowances',lineItems:'Quoted line items and quantities'},
  Proposal:{proposedScope:'Proposed work and options',proposalTerms:'Proposed terms',declined:'Declined or superseded options'},
  Agreement:{acceptedScope:'Final accepted scope and quantities',materials:'Products, finish and specifications',inclusions:'Final inclusions',exclusions:'Final exclusions',contractPrice:'Final agreed contract price',changeOrders:'Change orders and addenda',warranty:'Warranty and conditions',cancellation:'Cancellation terms'},
  Invoices:{deposit:'Deposit amount, method and stated disposition',materialPayment:'Material payments and stated disposition',otherPayments:'Other payments and stated disposition',balance:'Remaining balance',financing:'Financing terms',paymentSchedule:'Payment milestones and due dates'},
  Appointments:{booked:'Confirmed appointments, times and participants',preferences:'Tentative dates and preferences',followUp:'Promised contacts and timing'},
  Installers:{crew:'Installer names and responsibilities',installation:'Installation method, access and duration'},
  Inspection:{condition:'Observed condition and damage',inspection:'Inspection requirements and findings'},
  'Production handoff':{owner:'Production owner',nextAction:'Next actions and owners',selections:'Final and pending selections',permits:'Permit plan and responsibility',schedule:'Production sequence and lead times',unresolved:'Conflicts and open decisions'},
  Photos:{photos:'Photos discussed or required'}, Documents:{documents:'Referenced documents and outstanding paperwork'},
  Presentations:{presentations:'Presented designs and vision boards'}, Signatures:{signatures:'Reported signers, documents and signing status'},
  COC:{completion:'Completion, walkthrough and certificate details'}, History:{milestones:'Dated job milestones'},
};
export const CUSTOMER_FIELD_NAMES = Object.assign({}, ...Object.values(CUSTOMER_FIELD_MAP));
