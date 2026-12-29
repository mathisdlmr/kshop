-- CreateTable
CREATE TABLE "auctions" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "image_url" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "start_cents" BIGINT NOT NULL,
    "best_cents" BIGINT,
    "best_user_id" TEXT,
    "best_user_email" TEXT,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auctions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bids" (
    "id" UUID NOT NULL,
    "auction_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bids_auction_id_amount_cents_key" ON "bids"("auction_id", "amount_cents");

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_auction_id_fkey" FOREIGN KEY ("auction_id") REFERENCES "auctions"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Written by hand: Prisma cannot express them.
ALTER TABLE "auctions"
  ADD CHECK (status IN ('OPEN', 'CLOSED')),
  ADD CHECK (start_cents > 0),
  ADD CHECK (best_cents >= start_cents);

-- One open auction for each product.
CREATE UNIQUE INDEX "auctions_open" ON "auctions" ("product_id") WHERE "status" = 'OPEN';
