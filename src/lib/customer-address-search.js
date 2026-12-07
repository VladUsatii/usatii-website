import 'server-only';

export async function searchCustomerAddresses(query,{signal}={}) {
  const url=new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  url.search=new URLSearchParams({address:query,benchmark:'Public_AR_Current',format:'json'});
  const response=await fetch(url,{signal:signal || AbortSignal.timeout(6000)});
  if(!response.ok)throw Error('Address lookup unavailable.');
  const data=await response.json();
  return (data.result?.addressMatches || []).slice(0,8).map(({matchedAddress,addressComponents:c})=>({
    label:matchedAddress,address1:matchedAddress.split(',')[0].trim(),city:c.city,state:c.state,postalCode:c.zip,country:'United States',
  }));
}
