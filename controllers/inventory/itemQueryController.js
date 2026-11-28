"use strict";

const InventoryItem = require("../../models/InventoryItem");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { notFound } = require("../../utils/AppError");
const { HTTP_STATUS } = require("../../utils/errorCodes");
const { permissionsFor } = require("../../config/inventoryPermissions");
const { expireLapsedBatches, recalculateItemStock } = require("../../services/inventoryService");
const { serializeItem } = require("./inventory.serializers");
const { stockedBatchFields } = require("./itemBatches");
const { SORT_FIELDS, buildListFilter } = require("./inventory.filters");
const { assertCan, resolvePaging, pagingMeta } = require("./inventory.access");
const { loadLeadBatches } = require("../../services/inventory/leadBatches");

const getInventoryItems = asyncHandler(async (req, res) => {
  assertCan(req, "view");

  await expireLapsedBatches();

  const { pageNumber, pageLimit, skip } = resolvePaging(req.query);
  const filter = await buildListFilter(req.query);
  const sortSpec = SORT_FIELDS[String(req.query.sort ?? "updated_desc")] || SORT_FIELDS.updated_desc;

  const [items, total] = await Promise.all([
    InventoryItem.find(filter)
      .sort(sortSpec)
      .skip(skip)
      .limit(pageLimit)
      .populate("supplier", "name type")
      .lean(),
    InventoryItem.countDocuments(filter),
  ]);

  const leadBatch = await loadLeadBatches(items);

  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: "Inventory loaded successfully.",
    count: items.length,
    ...pagingMeta(total, pageNumber, pageLimit),
    permissions: permissionsFor(req.user.role),
    items: items.map((item) =>
      serializeItem(item, {
        batchNumber: leadBatch.get(String(item._id))?.batchNumber || "",
      })
    ),
  });
});

const getInventoryItem = asyncHandler(async (req, res) => {
  assertCan(req, "view");

  const itemId = assertValidObjectId(req.params.id, "inventory item");
  await expireLapsedBatches(itemId);
  await recalculateItemStock(itemId);

  const item = await InventoryItem.findById(itemId).populate("supplier", "name type").lean();
  if (!item) throw notFound("Inventory item not found.");

  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: "Inventory item loaded successfully.",
    permissions: permissionsFor(req.user.role),
    item: serializeItem(item, await stockedBatchFields(itemId)),
  });
});

module.exports = { getInventoryItems, getInventoryItem };
