export const WORK_FLOW_TABLE_ID = process.env.NEXT_PUBLIC_USATII_WORK_BOARD_ID || '';
export const BL_TRACKING_BOARD_ID = '';
export const SUBCONTRACTOR_DIRECTORY_BOARD_ID = '';
export const LEADS_BOARD_ID = process.env.NEXT_PUBLIC_USATII_LEADS_BOARD_ID || '';
export const WORK_OWNED_BOARD_IDS = [WORK_FLOW_TABLE_ID, LEADS_BOARD_ID].filter(Boolean);
