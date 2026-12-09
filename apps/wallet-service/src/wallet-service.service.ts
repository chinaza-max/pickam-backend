import * as bcrypt from 'bcrypt';
import { SaveBankAccountDto, WithdrawDto, ValidateBankAccountDto, DeleteBankAccountDto } from 'libs/dto';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from 'libs/prisma';
import { HttpService } from '@nestjs/axios';
import { SafeHavenService } from './safehaven.service';
import { TransactionType, TransactionStatus } from 'libs/constants';
import { firstValueFrom } from 'rxjs';
import { PaginationQueryDto, buildPaginatedResponse } from 'libs/common';

@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    private prisma: PrismaService,
    private httpService: HttpService,
    private safeHaven: SafeHavenService,
  ) {}

  async createWallet(userId: string) {
    const existing = await this.prisma.wallet.findUnique({
      where: { userId },
    });
    if (existing) {
      throw new ConflictException('Wallet already exists for this user');
    }

    // 1. Create wallet first so user wallet setup never fails
    const wallet = await this.prisma.wallet.create({
      data: {
        userId,
        balance: 0,
      },
    });

    // 2. Attempt initial virtual account provisioning safely (without test auto-funding)
    let virtualAcc: any = null;
    try {
      virtualAcc = await this.refreshVirtualAccount(userId, false);
    } catch (err) {
      this.logger.warn(
        `Initial virtual account provision deferred for user ${userId}: ${err.message}`,
      );
    }

    return { wallet, virtualAcc };
  }

  /**
   * Auto-funds the user's wallet after a delay (default 15 seconds) in test/sandbox mode.
   */
  scheduleAutoFunding(userId: string, accountNumber: string, amount = 10000, delayMs = 15000) {
    this.logger.log(
      `[TEST MODE] Scheduled auto-funding of ₦${amount} for user ${userId} on virtual account ${accountNumber} in ${delayMs / 1000} seconds...`,
    );

    setTimeout(async () => {
      try {
        const reference = `SAFEHAVEN_TEST_DEP_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        await this.handleSafeHavenWebhook({
          event: 'transfer.success',
          data: {
            accountNumber,
            amount,
            reference,
          },
        });
        this.logger.log(
          `[TEST MODE AUTO-FUND SUCCESS] Credited ₦${amount} to user ${userId} (Account: ${accountNumber}, Ref: ${reference})`,
        );
      } catch (err) {
        this.logger.error(`[TEST MODE AUTO-FUND FAILED] User ${userId}: ${err.message}`);
      }
    }, delayMs);
  }

  /**
   * Generates or updates a dynamic virtual account on demand for deposits.
   * Automatically schedules test mode funding after 15 seconds.
   */
  async refreshVirtualAccount(userId: string, autoFund = true, amount = 10000, delaySeconds = 15) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    let userDetails: any = null;
    try {
      const userServiceUrl = process.env.USER_SERVICE_URL || 'http://localhost:3001';
      const response = await firstValueFrom(
        this.httpService.get(`${userServiceUrl}/users/${userId}`),
      );
      userDetails = response.data?.data || response.data;
    } catch (err) {
      this.logger.warn(`Could not fetch user details for virtual account refresh: ${err.message}`);
    }

    if (!userDetails) {
      userDetails = {
        firstName: 'User',
        lastName: userId.slice(0, 8),
        email: `user_${userId}@pickam.com`,
        phoneNumber: '+2348000000000',
      };
    }

    const virtualAccountInfo = await this.safeHaven.generateVirtualAccount(
      userDetails.firstName || 'User',
      userDetails.lastName || '',
      userDetails.email || '',
      userDetails.phoneNumber || '+2348000000000',
    );

    let virtualAccount = await this.prisma.virtualAccount.findUnique({
      where: { walletId: wallet.id },
    });

    if (!virtualAccount) {
      virtualAccount = await this.prisma.virtualAccount.create({
        data: {
          walletId: wallet.id,
          bankName: virtualAccountInfo.bankName,
          accountName: virtualAccountInfo.accountName,
          accountNumber: virtualAccountInfo.accountNumber,
          provider: virtualAccountInfo.provider,
          expiresAt: virtualAccountInfo.expiresAt,
        },
      });
    } else {
      virtualAccount = await this.prisma.virtualAccount.update({
        where: { walletId: wallet.id },
        data: {
          bankName: virtualAccountInfo.bankName,
          accountName: virtualAccountInfo.accountName,
          accountNumber: virtualAccountInfo.accountNumber,
          provider: virtualAccountInfo.provider,
          expiresAt: virtualAccountInfo.expiresAt,
        },
      });
    }

    this.logger.log(`Provisioned new temporary SafeHaven virtual account for user ${userId}`);

    let isRider = userDetails?.role === 'RIDER';
    if (!isRider) {
      const userRecord = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { role: true },
      });
      isRider = userRecord?.role === 'RIDER';
    }
    const shouldAutoFund = autoFund && !isRider;

    if (shouldAutoFund) {
      this.scheduleAutoFunding(userId, virtualAccount.accountNumber, amount, delaySeconds * 1000);
    }

    return {
      virtualAccount,
      autoFunding: shouldAutoFund
        ? {
            enabled: true,
            amount,
            delaySeconds,
            message: `Test Mode: Wallet will be automatically credited with ₦${amount.toLocaleString()} in ${delaySeconds} seconds.`,
          }
        : null,
    };
  }

  async fundWalletTestMode(userId: string, requestedAmount?: number, requestedDelay?: number) {
    const amount = Number(requestedAmount) || 10000;
    const delaySeconds = requestedDelay !== undefined ? Number(requestedDelay) : 15;

    let wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });
    if (!wallet) {
      const created = await this.createWallet(userId);
      wallet = created.wallet;
    }

    let virtualAccount = await this.prisma.virtualAccount.findUnique({
      where: { walletId: wallet.id },
    });

    if (!virtualAccount || (virtualAccount.expiresAt && new Date() > new Date(virtualAccount.expiresAt))) {
      const refreshed = await this.refreshVirtualAccount(userId, false);
      virtualAccount = refreshed.virtualAccount;
    }

    this.scheduleAutoFunding(userId, virtualAccount.accountNumber, amount, delaySeconds * 1000);

    return {
      success: true,
      message: delaySeconds > 0
        ? `Funding initiated! ₦${amount.toLocaleString()} will be credited to your wallet in ${delaySeconds} seconds.`
        : `Funding initiated! ₦${amount.toLocaleString()} is being credited to your wallet.`,
      amount,
      scheduledInSeconds: delaySeconds,
      virtualAccount: {
        id: virtualAccount.id,
        bankName: virtualAccount.bankName,
        accountName: virtualAccount.accountName,
        accountNumber: virtualAccount.accountNumber,
        provider: virtualAccount.provider,
        expiresAt: virtualAccount.expiresAt,
      },
    };
  }

  async getBalance(userId: string) {
    let wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });

    if (!wallet) {
      const created = await this.createWallet(userId);
      wallet = created.wallet;
    }

    let virtualAccount = await this.prisma.virtualAccount.findUnique({
      where: { walletId: wallet.id },
    });

    if (!virtualAccount || (virtualAccount.expiresAt && new Date() > new Date(virtualAccount.expiresAt))) {
      try {
        const refreshed = await this.refreshVirtualAccount(userId, false);
        virtualAccount = refreshed.virtualAccount;
      } catch (err) {
        this.logger.warn(`Failed to auto-refresh dynamic virtual account for user ${userId}: ${err.message}`);
      }
    }

    return {
      userId: wallet.userId,
      balance: Number(wallet.balance),
      virtualAccount,
    };
  }

  async deductUnits(userId: string, amount: number, reference: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    const currentBalance = Number(wallet.balance);
    if (currentBalance < amount) {
      throw new BadRequestException('Insufficient units in wallet balance');
    }

    // Check if transaction ref exists to make it idempotent
    const checkTx = await this.prisma.transaction.findUnique({
      where: { reference },
    });
    if (checkTx) {
      return { success: true, message: 'Transaction already processed (idempotent)' };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.wallet.update({
        where: { userId },
        data: {
          balance: { decrement: amount },
        },
      });

      const transaction = await tx.transaction.create({
        data: {
          walletId: updatedWallet.id,
          amount,
          type: TransactionType.DEBIT,
          status: TransactionStatus.SUCCESS,
          reference,
          description: `Debit for order: ${reference}`,
        },
      });

      return { balance: Number(updatedWallet.balance), transaction };
    });

    return result;
  }

  async refundUnits(userId: string, amount: number, reference: string) {
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    // Check if already refunded to prevent double refunds
    const checkTx = await this.prisma.transaction.findUnique({
      where: { reference },
    });
    if (checkTx) {
      return { success: true, message: 'Refund already processed (idempotent)' };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.wallet.update({
        where: { userId },
        data: {
          balance: { increment: amount },
        },
      });

      const transaction = await tx.transaction.create({
        data: {
          walletId: updatedWallet.id,
          amount,
          type: TransactionType.CREDIT,
          status: TransactionStatus.SUCCESS,
          reference,
          description: `Refund for order: ${reference.replace('refund_', '')}`,
        },
      });

      return { balance: Number(updatedWallet.balance), transaction };
    });

    return result;
  }

  async creditUnits(userId: string, amount: number, reference: string, description?: string) {
    let wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });

    if (!wallet) {
      wallet = await this.prisma.wallet.create({
        data: {
          userId,
          balance: 0,
        },
      });
    }

    const checkTx = await this.prisma.transaction.findUnique({
      where: { reference },
    });
    if (checkTx) {
      return { success: true, message: 'Credit already processed (idempotent)', transaction: checkTx };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.wallet.update({
        where: { userId },
        data: {
          balance: { increment: amount },
        },
      });

      const transaction = await tx.transaction.create({
        data: {
          walletId: updatedWallet.id,
          amount,
          type: TransactionType.CREDIT,
          status: TransactionStatus.SUCCESS,
          reference,
          description: description || `Credit release: ${reference}`,
        },
      });

      return { balance: Number(updatedWallet.balance), transaction };
    });

    return result;
  }

  async getTransactions(userId: string, query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};

    if (userId !== 'ALL') {
      const wallet = await this.prisma.wallet.findUnique({
        where: { userId },
      });

      if (!wallet) {
        throw new NotFoundException('Wallet not found');
      }
      where.walletId = wallet.id;
    }

    if (query.search) {
      where.OR = [
        { reference: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    if (query.type) {
      where.type = query.type.toUpperCase();
    }
    if (query.status) {
      where.status = query.status.toUpperCase();
    }

    if (query.startDate || query.endDate) {
      where.createdAt = {};
      if (query.startDate) {
        where.createdAt.gte = new Date(query.startDate);
      }
      if (query.endDate) {
        where.createdAt.lte = new Date(query.endDate);
      }
    }

    const orderBy: any = {};
    const sortField = query.sort || 'createdAt';
    orderBy[sortField] = query.order || 'desc';

    const [transactions, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        skip,
        take: limit,
        orderBy,
      }),
      this.prisma.transaction.count({ where }),
    ]);

    const walletIds = Array.from(new Set(transactions.map((t) => t.walletId)));
    const walletUserMap = new Map<string, string>();
    const profileMap = new Map<string, string>();

    if (walletIds.length > 0) {
      try {
        const wallets = await this.prisma.wallet.findMany({
          where: { id: { in: walletIds } },
          select: { id: true, userId: true },
        });
        for (const w of wallets) {
          walletUserMap.set(w.id, w.userId);
        }
        const userIds = Array.from(new Set(wallets.map((w) => w.userId)));
        const [profiles, users] = await Promise.all([
          this.prisma.profile.findMany({
            where: { userId: { in: userIds } },
            select: { userId: true, firstName: true, lastName: true },
          }),
          this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, email: true },
          }),
        ]);
        const emailMap = new Map(users.map((u) => [u.id, u.email]));
        for (const p of profiles) {
          const fullName = `${p.firstName || ''} ${p.lastName || ''}`.trim();
          profileMap.set(p.userId, fullName || emailMap.get(p.userId) || 'User');
        }
        for (const u of users) {
          if (!profileMap.has(u.id)) {
            profileMap.set(u.id, u.email);
          }
        }
      } catch (err: any) {
        this.logger.warn(`Could not enrich wallet transactions: ${err.message}`);
      }
    }

    const formattedTransactions = transactions.map((t) => {
      const uId = walletUserMap.get(t.walletId) || '';
      return {
        id: t.id,
        walletId: t.walletId,
        userId: uId,
        userName: profileMap.get(uId) || 'Account Holder',
        amount: Number(t.amount),
        type: t.type,
        status: t.status,
        reference: t.reference,
        description: t.description,
        createdAt: t.createdAt,
      };
    });

    return buildPaginatedResponse(formattedTransactions, total, page, limit);
  }

  async handleSafeHavenWebhook(payload: any) {
    const { event, data } = payload;
    if (event !== 'transfer.success' || !data) {
      return { status: 'ignored', message: 'Event type not supported' };
    }

    const { accountNumber, amount, reference } = data;
    if (!accountNumber || !amount || !reference) {
      throw new BadRequestException('Invalid webhook data parameters');
    }

    const virtualAcc = await this.prisma.virtualAccount.findUnique({
      where: { accountNumber },
    });

    if (!virtualAcc) {
      throw new NotFoundException(
        `Virtual account not found for number: ${accountNumber}`,
      );
    }

    // Idempotency check
    const existingTx = await this.prisma.transaction.findUnique({
      where: { reference },
    });
    if (existingTx) {
      return {
        status: 'ignored',
        message: 'Webhook transaction reference already processed',
      };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.wallet.update({
        where: { id: virtualAcc.walletId },
        data: {
          balance: { increment: amount },
        },
      });

      await tx.transaction.create({
        data: {
          walletId: virtualAcc.walletId,
          amount,
          type: TransactionType.CREDIT,
          status: TransactionStatus.SUCCESS,
          reference,
          description: `Virtual Account Transfer Deposit`,
        },
      });
    });

    return { status: 'success', message: 'Wallet credited successfully' };
  }

  // ─── BANK ACCOUNT & WITHDRAWAL (SafeHaven) ───────────────────

  // ─── SECURITY: OTP FOR BANK ACCOUNT CHANGES ───────────────────

  async sendBankAccountOtp(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new NotFoundException("User not found");
    }

    try {
      const userServiceUrl = process.env.USER_SERVICE_URL || "http://localhost:3001";
      await firstValueFrom(
        this.httpService.post(`${userServiceUrl}/auth/send-otp`, {
          email: user.email,
          purpose: "BANK_ACCOUNT_CHANGE",
        }),
      );
    } catch (err) {
      this.logger.warn(`user-service send-otp call failed: ${err.message}. Creating OTP record directly.`);
      const cleanEmail = user.email.toLowerCase().trim();
      await this.prisma.otpRecord.updateMany({
        where: {
          email: { equals: cleanEmail, mode: "insensitive" },
          purpose: "BANK_ACCOUNT_CHANGE",
          used: false,
        },
        data: { used: true },
      });

      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const otpHash = await bcrypt.hash(otp, 10);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      await this.prisma.otpRecord.create({
        data: {
          email: user.email,
          otpHash,
          purpose: "BANK_ACCOUNT_CHANGE",
          expiresAt,
        },
      });
    }

    const maskedEmail = user.email.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => `${a}${"*".repeat(Math.max(1, b.length))}${c}`);
    return {
      success: true,
      message: `Security OTP sent to your registered email address (${maskedEmail}). Valid for 10 minutes.`,
    };
  }

  async verifyBankAccountOtp(userEmail: string, otp: string) {
    if (!otp) {
      throw new BadRequestException("Security OTP code is required to connect or update a bank account");
    }
    const cleanEmail = userEmail.toLowerCase().trim();
    const record = await this.prisma.otpRecord.findFirst({
      where: {
        email: { equals: cleanEmail, mode: "insensitive" },
        purpose: "BANK_ACCOUNT_CHANGE",
        used: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!record) {
      throw new BadRequestException("Security OTP is invalid or has expired. Please request a new OTP.");
    }

    const isMatch = await bcrypt.compare(otp.trim(), record.otpHash);
    if (!isMatch) {
      throw new BadRequestException("Incorrect OTP code. Please enter the valid 6-digit code sent to your email.");
    }

    await this.prisma.otpRecord.update({
      where: { id: record.id },
      data: { used: true },
    });
  }


  async getBankList() {
    try {
      const result = await this.safeHaven.getBankList();
      return result?.data || result;
    } catch (err) {
      this.logger.error(`getBankList failed: ${err.message}`);
      throw new BadRequestException(
        err?.response?.data?.message || "Failed to fetch bank list from payment gateway",
      );
    }
  }

  async validateBankAccount(bankCode: string, accountNumber: string) {
    if (!bankCode || !accountNumber) {
      throw new BadRequestException("bankCode and accountNumber are required");
    }
    try {
      const response = await this.safeHaven.nameEnquiry(bankCode, accountNumber);
      const data = response?.data || response;
      return {
        bankCode,
        accountNumber,
        accountName: data?.accountName || data?.name || "",
        nameEnquiryReference: data?.sessionId || data?.nameEnquiryReference || data?.reference || "",
      };
    } catch (err) {
      this.logger.error(`validateBankAccount failed: ${err.message}`);
      throw new BadRequestException(
        err?.response?.data?.message || "Could not validate bank account details. Please verify account number and bank code.",
      );
    }
  }

  async saveBankAccount(userId: string, dto: SaveBankAccountDto) {
    const { bankCode, accountNumber, bankName, setAsDefault = true, otp } = dto;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new NotFoundException("User not found");
    }

    // Enforce OTP verification before allowing bank account setup or modification
    await this.verifyBankAccountOtp(user.email, otp);

    const validated = await this.validateBankAccount(bankCode, accountNumber);
    if (!validated.accountName) {
      throw new BadRequestException("Invalid account details returned by bank enquiry");
    }

    if (setAsDefault) {
      await this.prisma.bankAccount.updateMany({
        where: { userId, isDeleted: false },
        data: { isDefault: false },
      });
    }

    const existing = await this.prisma.bankAccount.findFirst({
      where: {
        userId,
        bankCode,
        accountNumber,
      },
    });

    if (existing) {
      return this.prisma.bankAccount.update({
        where: { id: existing.id },
        data: {
          accountName: validated.accountName,
          bankName: bankName || existing.bankName || "SafeHaven MFB",
          nameEnquiryReference: validated.nameEnquiryReference,
          isDefault: setAsDefault,
          isDeleted: false,
        },
      });
    }

    const existingCount = await this.prisma.bankAccount.count({
      where: { userId, isDeleted: false },
    });
    const shouldDefault = setAsDefault || existingCount === 0;

    return this.prisma.bankAccount.create({
      data: {
        userId,
        bankCode,
        bankName: bankName || "SafeHaven MFB",
        accountNumber,
        accountName: validated.accountName,
        nameEnquiryReference: validated.nameEnquiryReference,
        isDefault: shouldDefault,
        isDeleted: false,
      },
    });
  }

  async getBankAccounts(userId: string) {
    return this.prisma.bankAccount.findMany({
      where: { userId, isDeleted: false },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
  }

  async deleteBankAccount(userId: string, accountId: string) {
    const account = await this.prisma.bankAccount.findFirst({
      where: { id: accountId, userId, isDeleted: false },
    });

    if (!account) {
      throw new NotFoundException("Connected bank account not found");
    }

    await this.prisma.bankAccount.update({
      where: { id: accountId },
      data: { isDeleted: true, isDefault: false },
    });

    if (account.isDefault) {
      const nextAcc = await this.prisma.bankAccount.findFirst({
        where: { userId, isDeleted: false },
        orderBy: { createdAt: "desc" },
      });
      if (nextAcc) {
        await this.prisma.bankAccount.update({
          where: { id: nextAcc.id },
          data: { isDefault: true },
        });
      }
    }

    return { success: true, message: "Bank account disconnected successfully" };
  }

  async withdraw(userId: string, dto: WithdrawDto) {
    const amount = Number(dto.amount);
    if (!amount || amount <= 0) {
      throw new BadRequestException("Amount must be greater than zero");
    }

    let targetBankCode = dto.bankCode;
    let targetAccountNumber = dto.accountNumber;
    let targetAccountName = "";

    if (!targetBankCode || !targetAccountNumber) {
      const defaultAccount = await this.prisma.bankAccount.findFirst({
        where: { userId, isDefault: true, isDeleted: false },
      });
      if (!defaultAccount) {
        const anyAccount = await this.prisma.bankAccount.findFirst({
          where: { userId, isDeleted: false },
          orderBy: { createdAt: "desc" },
        });
        if (!anyAccount) {
          throw new BadRequestException(
            "No connected bank account found. Please connect a bank account first or provide bankCode and accountNumber.",
          );
        }
        targetBankCode = anyAccount.bankCode;
        targetAccountNumber = anyAccount.accountNumber;
        targetAccountName = anyAccount.accountName;
      } else {
        targetBankCode = defaultAccount.bankCode;
        targetAccountNumber = defaultAccount.accountNumber;
        targetAccountName = defaultAccount.accountName;
      }
    }

    // Always do a fresh name enquiry to get a live session reference
    const enquiry = await this.validateBankAccount(targetBankCode, targetAccountNumber);
    targetAccountName = enquiry.accountName || targetAccountName;
    const nameEnquiryReference = enquiry.nameEnquiryReference;

    if (!nameEnquiryReference) {
      throw new BadRequestException("Failed to obtain a valid transfer session reference from the bank");
    }

    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
    });
    if (!wallet) {
      throw new NotFoundException("Wallet not found");
    }
    const currentBalance = Number(wallet.balance);
    if (currentBalance < amount) {
      throw new BadRequestException(`Insufficient balance. Current balance is ₦${currentBalance}`);
    }

    const debitAccNumber = this.safeHaven.getDebitAccountNumber();
    const reference = `WTH_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

    // Optimistic debit + create PENDING transaction
    const debitResult = await this.prisma.$transaction(async (tx) => {
      const updatedWallet = await tx.wallet.update({
        where: { userId },
        data: {
          balance: { decrement: amount },
        },
      });

      const transaction = await tx.transaction.create({
        data: {
          walletId: updatedWallet.id,
          amount,
          type: TransactionType.DEBIT,
          status: TransactionStatus.PENDING,
          reference,
          description: dto.narration || `Withdrawal to ${targetAccountName} (${targetAccountNumber})`,
        },
      });

      return { updatedWallet, transaction };
    });

    try {
      const transferResponse = await this.safeHaven.initiateTransfer({
        nameEnquiryReference,
        debitAccountNumber: debitAccNumber,
        beneficiaryBankCode: targetBankCode,
        beneficiaryAccountNumber: targetAccountNumber,
        amount,
        saveBeneficiary: false,
        narration: dto.narration || `Withdrawal payout ${reference}`,
        paymentReference: reference,
      });

      await this.prisma.transaction.update({
        where: { id: debitResult.transaction.id },
        data: { status: TransactionStatus.SUCCESS },
      });

      return {
        success: true,
        message: "Withdrawal initiated successfully",
        reference,
        amount,
        beneficiary: {
          accountName: targetAccountName,
          accountNumber: targetAccountNumber,
          bankCode: targetBankCode,
        },
        balance: Number(debitResult.updatedWallet.balance),
        gatewayResponse: transferResponse?.data || transferResponse,
      };
    } catch (transferError) {
      this.logger.error(`SafeHaven transfer failed for ref ${reference}: ${transferError.message}`);

      await this.prisma.$transaction(async (tx) => {
        await tx.wallet.update({
          where: { userId },
          data: {
            balance: { increment: amount },
          },
        });

        await tx.transaction.update({
          where: { id: debitResult.transaction.id },
          data: {
            status: TransactionStatus.FAILED,
            description: `Withdrawal FAILED (Refunded): ${transferError?.response?.data?.message || transferError.message}`,
          },
        });
      });

      throw new BadRequestException(
        transferError?.response?.data?.message ||
          "Withdrawal transfer failed. Your wallet balance has been restored.",
      );
    }
  }
}
