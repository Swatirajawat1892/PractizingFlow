/**
 * Minimal typings for `multer` (package ships without `.d.ts` in this toolchain).
 */
declare module "multer" {
  import type { Request } from "express";

  export interface MulterFile {
    fieldname: string;
    originalname: string;
    encoding: string;
    mimetype: string;
    size: number;
    destination: string;
    filename: string;
    path: string;
  }

  export interface Multer {
    array(fieldName: string, maxCount?: number): (req: Request, res: unknown, next: (err?: unknown) => void) => void;
  }

  export interface MulterFactory {
    diskStorage(options: {
      destination?: (
        req: Request,
        file: MulterFile,
        cb: (error: Error | null, destination: string) => void,
      ) => void;
      filename?: (req: Request, file: MulterFile, cb: (error: Error | null, filename: string) => void) => void;
    }): unknown;
    (options: { storage?: unknown; limits?: { fileSize?: number; files?: number } }): Multer;
  }

  const multer: MulterFactory;
  export default multer;
}
