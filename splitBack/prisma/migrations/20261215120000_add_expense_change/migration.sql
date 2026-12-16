-- CreateTable
CREATE TABLE "ExpenseChange" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "expenseId" INTEGER NOT NULL,
    "actorId" INTEGER NOT NULL,
    "changes" JSONB NOT NULL,
    "createdDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseChange_publicId_key" ON "ExpenseChange"("publicId");

-- CreateIndex
CREATE INDEX "ExpenseChange_expenseId_idx" ON "ExpenseChange"("expenseId");

-- AddForeignKey
ALTER TABLE "ExpenseChange" ADD CONSTRAINT "ExpenseChange_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseChange" ADD CONSTRAINT "ExpenseChange_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

