// Pruebas con base de datos real: SIEMPRE el MySQL de Docker local (127.0.0.1:3308). Se importa PRIMERO (los import de ESM se ejecutan antes que el resto del archivo).
process.env.DB_HOST = '127.0.0.1'; process.env.DB_PORT = '3308'; process.env.DB_USER = 'licitank';
process.env.DB_PASSWORD = 'licitank_local'; process.env.DB_NAME = 'licitank_dev';
process.env.JWT_SECRET ||= 'secreto-de-prueba-solo-local';
process.env.SMTP_HOST = ''; process.env.SOPORTE_EMAIL = ''; process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
export {};
