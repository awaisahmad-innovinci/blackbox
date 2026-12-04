import {
  businessDayEndUtc,
  businessDayStartUtc,
  formatMoney,
} from "@blackbox/shared";
import { escapeLike } from "@blackbox/shared";
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import type {
  PaginatedSaleRegister,
  PaginatedSales,
  SaleDetail,
  SaleListItem,
  SalePaymentMethod,
  SaleRegisterItem,
  SaleStatus,
} from "@blackbox/shared";
import {
  asFbrInvoiceStatus,
  DEFAULT_SALE_CUSTOMER_NAME,
  nextSaleNumber,
  saleBillTotalsFromInclusiveLines,
} from "@blackbox/shared";
import { randomUUID } from "node:crypto";
import { DataSource, EntityManager, Repository } from "typeorm";
import { getRequestTenant } from "../common/request-tenant";
import type { TenantContext } from "../common/tenant-context";
import {
  InventoryMovement,
  InventoryOutItem,
  ProductSku,
  Sale,
  SaleLine,
  SalePayment,
  Tenant,
  User,
  Warehouse,
} from "../db/entities";
import { FixedTenantContext } from "../inventory/common/fixed-tenant.context";
import {
  applyInventoryOutBalanceDelta,
  getInventoryOutBalanceQty,
} from "../inventory/inventory-out/inventory-out-balance";
import { rebuildInventoryOutBalanceFromDocuments } from "../inventory/inventory-out/inventory-out-balance-rebuild";
import {
  CreateSaleDto,
  ListSaleRegisterQueryDto,
  ListSalesQueryDto,
} from "./dto/sale.dto";
import { TillsService } from "../tills/tills.service";
import { ActivityLogService } from "../activity-log/activity-log.service";
import { SaleReturnsService } from "./sale-returns/sale-returns.service";
import { SaleReturn } from "../db/entities";

function toNum(value: string | null | undefined): number {
  if (value == null || value === "") return 0;
  return Number(value);
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

@Injectable()
export class SalesService {
  constructor(
    private readonly fixedTenant: FixedTenantContext,
    private readonly tills: TillsService,
    @Inject(forwardRef(() => SaleReturnsService))
    private readonly saleReturns: SaleReturnsService,
    private readonly dataSource: DataSource,
    @InjectRepository(Sale) private readonly sales: Repository<Sale>,
    @InjectRepository(SaleLine) private readonly saleLines: Repository<SaleLine>,
    @InjectRepository(SalePayment)
    private readonly salePayments: Repository<SalePayment>,
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    private readonly activityLog: ActivityLogService,
  ) {}

  async list(query: ListSalesQueryDto): Promise<PaginatedSales> {
    const tenantId = this.fixedTenant.tenantId;
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 100);

    const qb = this.sales
      .createQueryBuilder("s")
      .where("s.tenant_id = :tenantId", { tenantId });

    if (query.warehouseId) {
      qb.andWhere("s.warehouse_id = :warehouseId", {
        warehouseId: query.warehouseId,
      });
    }
    if (query.status) {
      qb.andWhere("s.status = :status", { status: query.status });
    }
    if (query.dateFrom) {
      qb.andWhere("s.posted_at >= :dateFrom", {
        dateFrom: businessDayStartUtc(query.dateFrom),
      });
    }
    if (query.dateTo) {
      qb.andWhere("s.posted_at <= :dateTo", {
        dateTo: businessDayEndUtc(query.dateTo),
      });
    }
    if (query.search?.trim()) {
      const term = `%${escapeLike(query.search.trim().toLowerCase())}%`;
      qb.andWhere("LOWER(s.sale_number) LIKE :term", { term });
    }

    if (query.hasFoc === true) {
      qb.andWhere(
        `EXISTS (
          SELECT 1 FROM sale_lines sl
          WHERE sl.sale_id = s.id AND sl.tenant_id = s.tenant_id
            AND COALESCE(sl.foc_quantity, 0) > 0
        )`,
      );
    } else if (query.hasFoc === false) {
      qb.andWhere(
        `NOT EXISTS (
          SELECT 1 FROM sale_lines sl
          WHERE sl.sale_id = s.id AND sl.tenant_id = s.tenant_id
            AND COALESCE(sl.foc_quantity, 0) > 0
        )`,
      );
    }

    const total = await qb.getCount();
    const rows = await qb
      .orderBy("s.posted_at", "DESC", "NULLS LAST")
      .addOrderBy("s.created_at", "DESC")
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getMany();

    const ids = rows.map((r) => r.id);
    const countById = new Map<string, number>();
    if (ids.length > 0) {
      const counts = await this.saleLines
        .createQueryBuilder("l")
        .select("l.sale_id", "saleId")
        .addSelect("COUNT(*)", "n")
        .where("l.tenant_id = :tenantId", { tenantId })
        .andWhere("l.sale_id IN (:...ids)", { ids })
        .groupBy("l.sale_id")
        .getRawMany<{ saleId: string; n: string }>();
      for (const c of counts) countById.set(c.saleId, Number(c.n));
    }

    const warehouseIds = [...new Set(rows.map((r) => r.warehouseId))];
    const warehouseNames = new Map<string, string>();
    if (warehouseIds.length > 0) {
      const warehouses = await this.dataSource
        .getRepository(Warehouse)
        .createQueryBuilder("w")
        .where("w.id IN (:...warehouseIds)", { warehouseIds })
        .getMany();
      for (const w of warehouses) warehouseNames.set(w.id, w.name);
    }

    const items: SaleListItem[] = rows.map((r) => ({
      id: r.id,
      saleNumber: r.saleNumber,
      warehouseId: r.warehouseId,
      warehouseName: warehouseNames.get(r.warehouseId) ?? "—",
      status: r.status as SaleStatus,
      total: toNum(r.total),
      itemCount: countById.get(r.id) ?? 0,
      postedAt: r.postedAt?.toISOString() ?? null,
      fbrStatus: asFbrInvoiceStatus(r.fbrStatus),
    }));

    return { items, total, page, pageSize };
  }

  async listRegister(
    query: ListSaleRegisterQueryDto,
    access: { includeSales: boolean; includeReturns: boolean },
  ): Promise<PaginatedSaleRegister> {
    const tenantId = this.fixedTenant.tenantId;
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 100);
    const includeSales = access.includeSales && query.kind !== "return";
    const includeReturns = access.includeReturns && query.kind !== "sale";
    if (!includeSales && !includeReturns) {
      return { items: [], total: 0, page, pageSize };
    }

    const params: unknown[] = [tenantId];
    const add = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    let saleWhere = "s.tenant_id = $1";
    let returnWhere = "r.tenant_id = $1";
    if (query.warehouseId) {
      const p = add(query.warehouseId);
      saleWhere += ` and s.warehouse_id = ${p}`;
      returnWhere += ` and r.warehouse_id = ${p}`;
    }
    if (query.status) {
      const p = add(query.status);
      saleWhere += ` and s.status = ${p}`;
      returnWhere += ` and r.status = ${p}`;
    }
    if (query.dateFrom) {
      const saleFrom = add(businessDayStartUtc(query.dateFrom));
      const returnFrom = add(query.dateFrom);
      saleWhere += ` and coalesce(s.posted_at, s.created_at) >= ${saleFrom}`;
      returnWhere += ` and r.return_date >= ${returnFrom}`;
    }
    if (query.dateTo) {
      const saleTo = add(businessDayEndUtc(query.dateTo));
      const returnTo = add(query.dateTo);
      saleWhere += ` and coalesce(s.posted_at, s.created_at) <= ${saleTo}`;
      returnWhere += ` and r.return_date <= ${returnTo}`;
    }
    if (query.search?.trim()) {
      const term = add(`%${escapeLike(query.search.trim().toLowerCase())}%`);
      saleWhere += ` and lower(s.sale_number) like ${term}`;
      returnWhere += ` and (lower(r.return_number) like ${term} or lower(coalesce(sale.sale_number, '')) like ${term})`;
    }
    if (query.hasFoc === true || query.hasFoc === false) {
      const saleFoc = `${query.hasFoc ? "" : "not "}exists (
        select 1 from sale_lines sl
        where sl.sale_id = s.id and sl.tenant_id = s.tenant_id
          and coalesce(sl.foc_quantity, 0) > 0
      )`;
      const returnFoc = `${query.hasFoc ? "" : "not "}exists (
        select 1 from sale_lines sl
        where sl.sale_id = r.sale_id and sl.tenant_id = r.tenant_id
          and coalesce(sl.foc_quantity, 0) > 0
      )`;
      saleWhere += ` and ${saleFoc}`;
      returnWhere += ` and ${returnFoc}`;
    }

    const branches: string[] = [];
    if (includeSales) {
      branches.push(`
        select
          s.id as id,
          'sale'::text as kind,
          s.sale_number as number,
          null::text as related_sale_number,
          s.warehouse_id as warehouse_id,
          coalesce(w.name, '—') as warehouse_name,
          s.status as status,
          (
            select count(*)::int from sale_lines l
            where l.sale_id = s.id and l.tenant_id = s.tenant_id
          ) as item_count,
          s.total as amount,
          coalesce(s.posted_at, s.created_at) as at,
          s.fbr_status as fbr_status
        from sales s
        left join warehouses w on w.id = s.warehouse_id
        where ${saleWhere}
      `);
    }
    if (includeReturns) {
      branches.push(`
        select
          r.id,
          'return'::text,
          r.return_number,
          nullif(sale.sale_number, ''),
          r.warehouse_id,
          coalesce(w.name, '—'),
          r.status,
          (
            select count(*)::int from sale_return_lines l
            where l.sale_return_id = r.id and l.tenant_id = r.tenant_id
          ),
          r.refund_total,
          coalesce(r.created_at, r.return_date::timestamptz),
          null::text
        from sale_returns r
        left join sales sale on sale.id = r.sale_id
        left join warehouses w on w.id = r.warehouse_id
        where ${returnWhere}
      `);
    }
    const union = branches.join(" union all ");
    const totalRows = await this.dataSource.query<{ cnt: string }[]>(
      `select count(*)::int as cnt from (${union}) register_rows`,
      params,
    );
    const limit = add(pageSize);
    const offset = add((page - 1) * pageSize);
    const rows = await this.dataSource.query<
      {
        id: string;
        kind: "sale" | "return";
        number: string;
        related_sale_number: string | null;
        warehouse_id: string;
        warehouse_name: string;
        status: string;
        item_count: number;
        amount: string;
        at: Date | string | null;
        fbr_status: string | null;
      }[]
    >(
      `select * from (${union}) register_rows
       order by at desc nulls last
       limit ${limit} offset ${offset}`,
      params,
    );
    const items: SaleRegisterItem[] = rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      number: row.number,
      relatedSaleNumber: row.related_sale_number,
      warehouseId: row.warehouse_id,
      warehouseName: row.warehouse_name,
      status: row.status,
      itemCount: Number(row.item_count),
      amount: toNum(row.amount),
      at:
        row.at instanceof Date
          ? row.at.toISOString()
          : row.at
            ? String(row.at)
            : null,
      fbrStatus: asFbrInvoiceStatus(row.fbr_status),
    }));
    return {
      items,
      total: Number(totalRows[0]?.cnt ?? 0),
      page,
      pageSize,
    };
  }

  async getById(id: string): Promise<SaleDetail> {
    const tenantId = this.fixedTenant.tenantId;
    const header = await this.sales.findOne({
      where: { id, tenantId },
      relations: { warehouse: true },
    });
    if (!header) throw new NotFoundException("Sale not found");
    return this.toDetail(header);
  }

  async create(
    dto: CreateSaleDto,
    user: TenantContext,
    saleId = randomUUID(),
  ): Promise<SaleDetail> {
    const tenantId = this.fixedTenant.tenantId;
    if (!dto.items?.length) {
      throw new BadRequestException("At least one line item is required");
    }

    const merged = new Map<
      string,
      {
        productSkuId: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
        gstPercent: number;
        hsCode: string | null;
        sellUnit: "pc" | "box";
        barcode: string | null;
        discountPercent: number;
        focQuantity: number;
      }
    >();
    for (const item of dto.items) {
      const qty = round4(Number(item.quantity));
      const unitPrice = round4(Number(item.unitPrice));
      const lineTotal = round4(Number(item.lineTotal));
      const focRaw = Number(item.focQuantity ?? 0);
      const focQuantity = Math.max(0, Math.floor(focRaw));
      const discountPercent = round4(Number(item.discountPercent ?? 0));
      const gstPercent = round4(Number(item.gstPercent ?? 0));
      const hsCode = item.hsCode?.trim() || null;
      if (!(qty >= 0)) {
        throw new BadRequestException("Quantity cannot be negative");
      }
      if (focRaw !== focQuantity) {
        throw new BadRequestException("FOC quantity must be a whole number");
      }
      if (qty === 0 && !(focQuantity > 0)) {
        throw new BadRequestException(
          "Line must have a quantity or FOC quantity",
        );
      }
      if (qty === 0 && lineTotal !== 0) {
        throw new BadRequestException(
          "FOC-only line cannot have a bill amount",
        );
      }
      if (discountPercent < 0 || discountPercent > 100) {
        throw new BadRequestException("Discount % must be between 0 and 100");
      }
      const existing = merged.get(item.productSkuId);
      if (existing) {
        existing.quantity = round4(existing.quantity + qty);
        existing.lineTotal = round4(existing.lineTotal + lineTotal);
        existing.focQuantity = round4(existing.focQuantity + focQuantity);
      } else {
        merged.set(item.productSkuId, {
          productSkuId: item.productSkuId,
          quantity: qty,
          unitPrice,
          lineTotal,
          gstPercent,
          hsCode,
          sellUnit: item.sellUnit ?? "pc",
          barcode: item.barcode ?? null,
          discountPercent,
          focQuantity,
        });
      }
    }

    const hasFoc = [...merged.values()].some((line) => line.focQuantity > 0);
    if (hasFoc) {
      if (!dto.supervisorUserId?.trim()) {
        throw new BadRequestException(
          "FOC sales require manager approval (supervisorUserId)",
        );
      }
      await this.assertSupervisorUser(tenantId, dto.supervisorUserId.trim());
    }

    // Option A: bill GST comes from per-line SKU GST on inclusive prices only.
    const billLines = [...merged.values()].map((line) => ({
      lineTotal: line.lineTotal,
      gstPercent: line.gstPercent,
    }));
    const tax = saleBillTotalsFromInclusiveLines(billLines);
    const subtotal = tax.subtotal;
    const gstRate = 0;
    const salesTaxRate = 0;

    let pendingReturn: SaleReturn | null = null;
    let billDue = tax.total;
    let cashBackFromCredit = 0;
    if (dto.pendingReturnId) {
      pendingReturn = await this.dataSource.manager.findOne(SaleReturn, {
        where: {
          id: dto.pendingReturnId,
          tenantId,
          status: "PENDING",
        },
      });
      if (!pendingReturn) {
        throw new BadRequestException("Pending return voucher not found");
      }
      const credit = round4(toNum(pendingReturn.refundTotal));
      billDue = round4(Math.max(0, tax.total - credit));
      cashBackFromCredit = round4(Math.max(0, credit - tax.total));
    }

    const paymentTotal = round4(
      (dto.payments ?? []).reduce((sum, p) => sum + Number(p.amount), 0),
    );
    if (round4(paymentTotal) !== billDue) {
      throw new BadRequestException(
        `Payment total (${paymentTotal}) must equal amount due (${billDue})`,
      );
    }
    if (billDue === 0 && cashBackFromCredit === 0 && !dto.pendingReturnId) {
      throw new BadRequestException("At least one payment is required");
    }
    if (billDue > 0 && (!dto.payments?.length)) {
      throw new BadRequestException("At least one payment is required");
    }

    const ctx = getRequestTenant();
    const postedAt = new Date();
    const cashPaymentTotal = round4(
      (dto.payments ?? [])
        .filter((p) => p.method === "CASH")
        .reduce((sum, p) => sum + Number(p.amount), 0),
    );

    if (ctx?.userId) {
      await this.tills.assertCanPostSale(
        this.dataSource.manager,
        tenantId,
        ctx.userId,
        user.permissions,
        cashPaymentTotal,
      );
      if (cashBackFromCredit > 0) {
        await this.tills.assertCanPayCashRefund(
          this.dataSource.manager,
          tenantId,
          ctx.userId,
          user.permissions,
          cashBackFromCredit,
        );
      }
    }

    const customerName =
      dto.customerName?.trim() || DEFAULT_SALE_CUSTOMER_NAME;
    const cashTendered =
      dto.cashTendered != null && dto.cashTendered > 0
        ? round4(dto.cashTendered)
        : null;

    const posted = await this.dataSource.transaction(async (manager) => {
      const warehouse = await manager.getRepository(Warehouse).findOne({
        where: { id: dto.warehouseId, tenantId, status: "active" },
      });
      if (!warehouse) {
        throw new BadRequestException("Warehouse not found or inactive");
      }

      const tenant = await manager.getRepository(Tenant).findOne({
        where: { id: tenantId },
      });
      const saleNumber =
        dto.saleNumber?.trim() ||
        (await this.allocateSaleNumber(manager, tenantId, tenant?.name ?? "Store"));

      let postedByName: string | null = null;
      if (ctx?.userId) {
        const postedUser = await manager.getRepository(User).findOne({
          where: { id: ctx.userId, tenantId },
        });
        postedByName = postedUser?.fullName?.trim() || null;
      }

      const header = manager.create(Sale, {
        id: saleId,
        tenantId,
        warehouseId: warehouse.id,
        saleNumber,
        status: "POSTED",
        subtotal: String(subtotal),
        gstRate: String(gstRate),
        gstAmount: String(tax.gstAmount),
        salesTaxRate: String(salesTaxRate),
        salesTaxAmount: String(tax.salesTaxAmount),
        total: String(tax.total),
        customerName,
        deviceId: ctx?.deviceId ?? null,
        postedBy: ctx?.userId ?? null,
        postedByName,
        postedAt,
        cashTendered:
          cashTendered != null ? String(cashTendered) : null,
        notes: dto.notes?.trim() ?? "",
        fbrStatus: user.permissions.includes("sales.non_fbr")
          ? "excluded"
          : "pending",
      });
      await manager.save(header);

      const detailLines: SaleDetail["items"] = [];

      for (const line of merged.values()) {
        const productSku = await manager.getRepository(ProductSku).findOne({
          where: { id: line.productSkuId, tenantId, status: "active" },
          relations: { product: true },
        });
        if (!productSku) {
          throw new BadRequestException(
            `Product SKU ${line.productSkuId} not found or inactive`,
          );
        }

        const balanceQty = await getInventoryOutBalanceQty(
          manager,
          tenantId,
          warehouse.id,
          line.productSkuId,
        );
        if (line.quantity + line.focQuantity > balanceQty) {
          throw new BadRequestException(
            `Sale exceeds POS balance for ${productSku.sku}: requested ${line.quantity + line.focQuantity}, available ${balanceQty}`,
          );
        }

        const balance = await manager.getRepository(InventoryOutItem).findOne({
          where: {
            tenantId,
            warehouseId: warehouse.id,
            productSkuId: line.productSkuId,
          },
        });
        const unitCost = balance ? toNum(balance.unitCost) : toNum(productSku.costPrice);

        const lineId = randomUUID();
        const inventoryQty = round4(line.quantity + line.focQuantity);
        await manager.save(
          manager.create(SaleLine, {
            id: lineId,
            tenantId,
            saleId: header.id,
            productSkuId: line.productSkuId,
            quantity: String(line.quantity),
            unitPrice: String(line.unitPrice),
            lineTotal: String(line.lineTotal),
            gstPercent: String(line.gstPercent),
            hsCode: line.hsCode || productSku.hsCode || null,
            discountPercent: String(line.discountPercent),
            focQuantity: String(line.focQuantity),
            sellUnit: line.sellUnit,
            barcode: line.barcode,
          }),
        );

        await applyInventoryOutBalanceDelta(
          manager,
          tenantId,
          warehouse.id,
          line.productSkuId,
          -inventoryQty,
          unitCost,
        );

        const movementId = randomUUID();
        await manager.save(
          manager.create(InventoryMovement, {
            id: movementId,
            tenantId,
            productSkuId: line.productSkuId,
            warehouseId: warehouse.id,
            movementType: "SALE",
            quantity: String(inventoryQty),
            referenceType: "sale",
            referenceId: header.id,
            reason: `Sale ${saleNumber}`,
          }),
        );

        detailLines.push({
          id: lineId,
          productSkuId: line.productSkuId,
          productName: productSku.product?.name ?? "—",
          variantName: productSku.variantName,
          sizeValue: productSku.sizeValue,
          sizeUnit: productSku.sizeUnit,
          sku: productSku.sku,
          barcode: line.barcode ?? productSku.barcode,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
          gstPercent: line.gstPercent,
          hsCode: line.hsCode || productSku.hsCode || null,
          sellUnit: line.sellUnit,
          discountPercent: line.discountPercent,
          focQuantity: line.focQuantity,
        });
      }

      const detailPayments: SaleDetail["payments"] = [];
      for (const payment of dto.payments ?? []) {
        const paymentId = randomUUID();
        await manager.save(
          manager.create(SalePayment, {
            id: paymentId,
            tenantId,
            saleId: header.id,
            method: payment.method,
            amount: String(round4(Number(payment.amount))),
            reference: payment.reference?.trim() ?? "",
          }),
        );
        detailPayments.push({
          id: paymentId,
          method: payment.method as SalePaymentMethod,
          amount: round4(Number(payment.amount)),
          reference: payment.reference?.trim() ?? "",
        });
      }

      if (ctx?.userId) {
        await this.tills.applyCashFromSale(
          manager,
          tenantId,
          ctx.userId,
          user.permissions,
          cashPaymentTotal,
        );
        if (cashBackFromCredit > 0) {
          await this.tills.applyCashRefund(
            manager,
            tenantId,
            ctx.userId,
            user.permissions,
            cashBackFromCredit,
          );
        }
      }

      if (pendingReturn && ctx?.userId) {
        await this.saleReturns.completeWithSale(
          manager,
          pendingReturn.id,
          header.id,
          user,
        );
      }

      const detail: SaleDetail = {
        id: header.id,
        saleNumber: header.saleNumber,
        warehouseId: header.warehouseId,
        warehouseName: warehouse.name,
        status: "POSTED",
        subtotal,
        gstRate,
        gstAmount: tax.gstAmount,
        salesTaxRate,
        salesTaxAmount: tax.salesTaxAmount,
        total: tax.total,
        customerName: header.customerName,
        cashTendered: header.cashTendered
          ? toNum(header.cashTendered)
          : null,
        notes: header.notes,
        deviceId: header.deviceId,
        postedBy: header.postedBy,
        postedByName: header.postedByName,
        postedAt: postedAt.toISOString(),
        items: detailLines,
        payments: detailPayments,
        createdAt: header.createdAt.toISOString(),
        updatedAt: header.updatedAt.toISOString(),
      };

      await rebuildInventoryOutBalanceFromDocuments(manager, tenantId);
      return detail;
    });

    const actorUserId = posted.postedBy ?? getRequestTenant()?.userId;
    if (actorUserId) {
      await this.activityLog.logFromContext({
        tenantId: this.fixedTenant.tenantId,
        eventType: "sale.posted",
        actorUserId,
        summary: `Posted sale ${posted.saleNumber} for Rs ${formatMoney(posted.total)}`,
        metadata: {
          saleId: posted.id,
          saleNumber: posted.saleNumber,
          total: posted.total,
        },
      });
    }
    return posted;
  }

  async void(id: string): Promise<SaleDetail> {
    const tenantId = this.fixedTenant.tenantId;
    return this.dataSource.transaction(async (manager) => {
      const header = await manager.getRepository(Sale).findOne({
        where: { id, tenantId },
        relations: { warehouse: true },
      });
      if (!header) throw new NotFoundException("Sale not found");
      if (header.status === "VOID") {
        throw new BadRequestException("Sale is already void");
      }
      if (header.status !== "POSTED") {
        throw new BadRequestException("Only posted sales can be voided");
      }

      const lines = await manager.getRepository(SaleLine).find({
        where: { saleId: id, tenantId },
      });

      for (const line of lines) {
        // Restore billed + FOC units (both were deducted on post).
        const qty = round4(toNum(line.quantity) + toNum(line.focQuantity));
        if (!(qty > 0)) continue;
        const balance = await manager.getRepository(InventoryOutItem).findOne({
          where: {
            tenantId,
            warehouseId: header.warehouseId,
            productSkuId: line.productSkuId,
          },
        });
        const unitCost = balance
          ? toNum(balance.unitCost)
          : toNum(line.unitPrice);
        await applyInventoryOutBalanceDelta(
          manager,
          tenantId,
          header.warehouseId,
          line.productSkuId,
          qty,
          unitCost,
        );
      }

      header.status = "VOID";
      header.updatedAt = new Date();
      await manager.save(header);

      await rebuildInventoryOutBalanceFromDocuments(manager, tenantId);
      return this.toDetail(header, manager);
    });
  }

  private async toDetail(
    header: Sale,
    manager?: EntityManager,
  ): Promise<SaleDetail> {
    const tenantId = header.tenantId;
    const lineRepo = manager
      ? manager.getRepository(SaleLine)
      : this.saleLines;
    const payRepo = manager
      ? manager.getRepository(SalePayment)
      : this.salePayments;

    const lines = await lineRepo.find({
      where: { saleId: header.id, tenantId },
      relations: { productSku: { product: true } },
      order: { createdAt: "ASC" },
    });
    const payments = await payRepo.find({
      where: { saleId: header.id, tenantId },
      order: { createdAt: "ASC" },
    });

    return {
      id: header.id,
      saleNumber: header.saleNumber,
      warehouseId: header.warehouseId,
      warehouseName: header.warehouse?.name ?? "—",
      status: header.status as SaleStatus,
      subtotal: toNum(header.subtotal),
      gstRate: toNum(header.gstRate),
      gstAmount: toNum(header.gstAmount),
      salesTaxRate: toNum(header.salesTaxRate),
      salesTaxAmount: toNum(header.salesTaxAmount),
      total: toNum(header.total),
      customerName: header.customerName ?? DEFAULT_SALE_CUSTOMER_NAME,
      cashTendered: header.cashTendered ? toNum(header.cashTendered) : null,
      notes: header.notes,
      deviceId: header.deviceId,
      postedBy: header.postedBy,
      postedByName: header.postedByName,
      postedAt: header.postedAt?.toISOString() ?? null,
      items: lines.map((l) => ({
        id: l.id,
        productSkuId: l.productSkuId,
        productName: l.productSku?.product?.name ?? "—",
        variantName: l.productSku?.variantName ?? "",
        sizeValue: l.productSku?.sizeValue ?? null,
        sizeUnit: l.productSku?.sizeUnit ?? null,
        sku: l.productSku?.sku ?? "—",
        barcode: l.barcode ?? l.productSku?.barcode ?? null,
        quantity: toNum(l.quantity),
        unitPrice: toNum(l.unitPrice),
        lineTotal: toNum(l.lineTotal),
        gstPercent: toNum(l.gstPercent),
        hsCode: l.hsCode,
        sellUnit: (l.sellUnit as "pc" | "box") ?? "pc",
        discountPercent: toNum(l.discountPercent),
        focQuantity: toNum(l.focQuantity),
      })),
      payments: payments.map((p) => ({
        id: p.id,
        method: p.method as SalePaymentMethod,
        amount: toNum(p.amount),
        reference: p.reference,
      })),
      fbrInvoiceNumber: header.fbrInvoiceNumber,
      fbrStatus: asFbrInvoiceStatus(header.fbrStatus),
      fbrError: header.fbrError,
      fbrSubmittedAt: header.fbrSubmittedAt?.toISOString() ?? null,
      fbrSellerNtn: header.fbrSellerNtn,
      createdAt: header.createdAt.toISOString(),
      updatedAt: header.updatedAt.toISOString(),
    };
  }

  private async allocateSaleNumber(
    manager: EntityManager,
    tenantId: string,
    businessName: string,
  ): Promise<string> {
    const existing = await manager
      .getRepository(Sale)
      .createQueryBuilder("s")
      .select("s.sale_number", "saleNumber")
      .where("s.tenant_id = :tenantId", { tenantId })
      .getRawMany<{ saleNumber: string }>();
    return nextSaleNumber(
      businessName,
      existing.map((r) => r.saleNumber),
    );
  }

  private async assertSupervisorUser(
    tenantId: string,
    supervisorUserId: string,
  ): Promise<void> {
    const count = await this.dataSource
      .getRepository(User)
      .createQueryBuilder("u")
      .innerJoin("u.userRoles", "ur")
      .innerJoin("ur.role", "r")
      .where("u.id = :supervisorUserId", { supervisorUserId })
      .andWhere("u.tenant_id = :tenantId", { tenantId })
      .andWhere("u.is_active = true")
      .andWhere("r.key IN (:...keys)", { keys: ["OWNER", "MANAGER"] })
      .getCount();
    if (count === 0) {
      throw new BadRequestException(
        "FOC sales require approval from a manager or owner",
      );
    }
  }
}
