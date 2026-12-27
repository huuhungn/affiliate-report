// The limits of the film-again suggestion. Apart from the engine, so the text that states them does not pull it in.

/** The newest video of the product is at least this old. */
export const REST_DAYS = 14;
/** Videos with their first 30 days over and imported, that the median is read from. */
export const MIN_VIDEOS = 3;
/** Accepted orders of the product in the last RECENT_DAYS of the data: it still sells. */
export const MIN_RECENT_ORDERS = 2;
export const RECENT_DAYS = 14;
/** An account whose data ends earlier than this before today is not judged. */
export const FRESH_DAYS = 7;
