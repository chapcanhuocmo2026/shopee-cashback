/**
 * Chot cuoi: mac dinh Node tat process khi co 1 promise bi tu choi ma khong ai .catch(). Web va bot Zalo chung
 * 1 process nen mot cho quen .catch() la mat ca hai. O day chi ghi
 * log. CO Y khong chan `uncaughtException`: loi dong bo thi trang thai khong con tin duoc, de may chu khoi dong lai.
 */
export function installRejectionGuard(): void {
  process.on("unhandledRejection", (reason) => {
    console.error("[process] promise bi tu choi ma khong ai bat:", reason);
  });
}
