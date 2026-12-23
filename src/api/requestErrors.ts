import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Boc MOI route async. Express 4 khong bat loi cua promise: route async nem loi ngoai try/catch thi request treo va Node
 * tat CA process. Boc vao day thi loi di xuong bo xu ly loi chung nhu route thuong. Co test quet src/api.
 */
export function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}
