export class SafeError extends Error {
  constructor(status,message){super(message);this.safeStatus=status;this.safeMessage=message;}
}
export const invalid=()=>new SafeError(400,'The authorized Jev packet is invalid or exceeds the allowed scope.');
export const upstream=()=>new SafeError(502,'The provider did not return a verified receipt. Check the reservation before retrying.');
