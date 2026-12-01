import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler";
import * as scimController from "./scim.controller";

export const scimV2Router = Router();

// Discovery is anonymous per RFC 7644 §4
scimV2Router.get(
  "/ServiceProviderConfig",
  scimController.handleGetServiceProviderConfig
);

scimV2Router.use(scimController.requireScimAuth);

scimV2Router.get("/Users", asyncHandler(scimController.handleListUsers));
scimV2Router.get("/Users/:id", asyncHandler(scimController.handleGetUser));
scimV2Router.post("/Users", asyncHandler(scimController.handleCreateUser));
scimV2Router.put("/Users/:id", asyncHandler(scimController.handleUpdateUser));
scimV2Router.patch("/Users/:id", asyncHandler(scimController.handlePatchUser));
scimV2Router.delete("/Users/:id", asyncHandler(scimController.handleDeleteUser));

scimV2Router.use(scimController.scimErrorHandler);
