import { distanceMeters } from './clock-engine';
// Census Public_AR_Current match for 3235 Sunrise Blvd, Rancho Cordova CA 95742.
export const INSTALLER_TRAVEL_POLICY = Object.freeze({version:1,originAddress:'3235 Sunrise Blvd, Rancho Cordova, CA 95742',originLatitude:38.584891171271,originLongitude:-121.265063395538,travelRadiusMeters:30*1609.344,arrivalRadiusMeters:150,maxAccuracyMeters:75});
export function installerTravelTarget(sample,currentType,policy){
 if(!policy||!Number.isFinite(sample.latitude)||Math.abs(sample.latitude)>90||!Number.isFinite(sample.longitude)||Math.abs(sample.longitude)>180||!Number.isFinite(sample.accuracyMeters)||sample.accuracyMeters<0||sample.accuracyMeters>policy.maxAccuracyMeters)return null;
 const site=distanceMeters(sample.latitude,sample.longitude,policy.siteLatitude,policy.siteLongitude);
 if(site==null)return null;
 // Assigned-job arrival wins even when that job is beyond the office boundary.
 if(site+sample.accuracyMeters<=policy.arrivalRadiusMeters)return currentType==='travel'?'regular':null;
 const office=distanceMeters(sample.latitude,sample.longitude,policy.originLatitude,policy.originLongitude);
 if(site-sample.accuracyMeters>policy.arrivalRadiusMeters&&office-sample.accuracyMeters>policy.travelRadiusMeters)return currentType==='regular'?'travel':null;
 return null;
}
export class InstallerTravelDetector {
 constructor(policy){this.policy=policy;}
 previous=null;
 reset(){this.previous=null;}
 observe(sample,currentType,manualUntil=0){
 const timestamp=Number(sample.timestamp);
 if(!Number.isFinite(timestamp)||timestamp<manualUntil||this.previous!=null&&timestamp<=this.previous){this.reset();return null;}
 this.previous=timestamp;
 return installerTravelTarget(sample,currentType,this.policy);
 }
}
