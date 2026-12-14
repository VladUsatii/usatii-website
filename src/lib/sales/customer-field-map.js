// Each key is also the extraction schema key and the saved section-evidence key.
export const CUSTOMER_FIELD_MAP = {
  Information: {
    name:'Customer name', additionalContacts:'Other owners, contacts and roles', email:'Primary email', phone:'Primary phone',
    phoneType:'Phone type', otherContacts:'Alternate contact details', contactPreference:'Contact preference',
    organization:'Customer record organization', jobName:'Project name', description:'Project description',
    leadSource:'Lead source', assignees:'Assigned staff', labels:'Project labels or government project designation',
    address1:'Business street address', address2:'Business unit or suite', city:'Business city', state:'Business state', postalCode:'Business postal code', country:'Business country',
    mailingSame:'Mailing and business addresses explicitly the same', mailingStreet:'Mailing street address', mailingUnit:'Mailing unit or suite',
    mailingCity:'Mailing city', mailingState:'Mailing state', mailingZip:'Mailing postal code', mailingCountry:'Mailing country',
  },
  Notes:{goals:'Customer goals',expectations:'Customer expectations',access:'Account access and permissions',concerns:'Concerns and constraints',other:'Other project requirements'},
  Estimates:{alternatives:'Earlier estimates and alternatives',discounts:'Discounts and credits',lineItems:'Quoted line items and quantities'},
  Proposal:{proposedScope:'Proposed work and options',proposalTerms:'Proposed terms',declined:'Declined or superseded options'},
  Agreement:{acceptedScope:'Final accepted scope and quantities',materials:'Technical specifications and dependencies',inclusions:'Final inclusions',exclusions:'Final exclusions',contractPrice:'Final agreed contract price',changeOrders:'Change orders and addenda',warranty:'Warranty and conditions',cancellation:'Cancellation terms'},
  Invoices:{deposit:'Deposit amount, method and stated disposition',materialPayment:'Milestone payments and stated disposition',otherPayments:'Other payments and stated disposition',balance:'Remaining balance',financing:'Financing terms',paymentSchedule:'Payment milestones and due dates'},
  Appointments:{booked:'Confirmed appointments, times and participants',preferences:'Tentative dates and preferences',followUp:'Promised contacts and timing'},
  Installers:{crew:'Hardware installer names and responsibilities',installation:'Installation method, access and duration'},
  'Project handoff':{owner:'Project lead',nextAction:'Next actions and owners',selections:'Open technical decisions',schedule:'Milestones and delivery dates',unresolved:'Conflicts and open decisions'},
  Photos:{photos:'Photos discussed or required'}, Documents:{documents:'Referenced documents and outstanding paperwork'},
  Presentations:{presentations:'Product demos and designs'}, Signatures:{signatures:'Reported signers, documents and signing status'},
  History:{milestones:'Dated project milestones'},
};
export const CUSTOMER_FIELD_NAMES = Object.assign({}, ...Object.values(CUSTOMER_FIELD_MAP));
