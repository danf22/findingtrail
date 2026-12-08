/**
 * Único punto donde se decide el modo de MFA de Cognito.
 *
 * DECISIÓN PENDIENTE (acceso de judges): documentar TOTP para la cuenta demo
 * o relajar MFA solo en modo demo. Hasta que se decida, MFA es OBLIGATORIO.
 * Cambiar el modo requiere editar solo este archivo.
 */
export const MFA_MODE: 'REQUIRED' | 'OPTIONAL' | 'OFF' = 'REQUIRED';
