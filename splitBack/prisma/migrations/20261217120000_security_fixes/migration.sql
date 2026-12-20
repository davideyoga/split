-- CreateTable
CREATE TABLE "GroupBan" (
    "id" SERIAL NOT NULL,
    "groupId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroupBan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginAttempt" (
    "id" SERIAL NOT NULL,
    "emailKey" TEXT NOT NULL,
    "deviceKey" TEXT,
    "kind" TEXT NOT NULL,
    "createdDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GroupBan_userId_idx" ON "GroupBan"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "GroupBan_groupId_userId_key" ON "GroupBan"("groupId", "userId");

-- CreateIndex
CREATE INDEX "LoginAttempt_emailKey_deviceKey_kind_createdDate_idx" ON "LoginAttempt"("emailKey", "deviceKey", "kind", "createdDate");

-- CreateIndex
CREATE INDEX "LoginAttempt_createdDate_idx" ON "LoginAttempt"("createdDate");

-- AddForeignKey
ALTER TABLE "GroupBan" ADD CONSTRAINT "GroupBan_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupBan" ADD CONSTRAINT "GroupBan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Passo dati scritto a mano: Better Auth salvava in
-- chiaro i token del login con Google/Apple (l'ID token vale ancora un'ora e il
-- backend lo accetterebbe di nuovo). L'app non chiama mai le API dei provider,
-- quindi non servono: da ora non si salvano (auth.factory.ts), e quelli gia'
-- salvati si cancellano. Le righe restano: collegano l'account al provider.
UPDATE "Account" SET "idToken" = NULL, "accessToken" = NULL, "refreshToken" = NULL
WHERE "idToken" IS NOT NULL OR "accessToken" IS NOT NULL OR "refreshToken" IS NOT NULL;
