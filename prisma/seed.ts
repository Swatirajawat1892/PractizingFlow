import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function seedAdminUser() {
  const username = process.env.ADMIN_USERNAME || "admin";
  const password = process.env.ADMIN_PASSWORD || "admin";

  console.log(`Seeding admin user "${username}" with password "${password}"`);

  // Need a Practice row to satisfy PracticeId
  const practice = await prisma.practice.findFirst();
  if (!practice) {
    throw new Error(
      "No Practice found in database. Please insert at least one Practice row first.",
    );
  }

  // Need a ConfigPosition for PositionId
  let position = await prisma.configPosition.findFirst();
  if (!position) {
    position = await prisma.configPosition.create({
      data: {
        Id: 1,
        PositionName: "Admin",
      } as any,
    });
  }

  const passwordBuffer = Buffer.from(password, "utf8");

  // Find existing user by UserName
  let user = await prisma.pZ_User.findFirst({
    where: { UserName: username },
  });

  if (user) {
    user = await prisma.pZ_User.update({
      where: { Id: user.Id },
      data: {
        UserPassword: passwordBuffer,
        IsAdmin: true,
        Active: true,
        IsHide: false,
        PositionId: position.Id,
        ModifiedBy: "SEED",
        ModifiedDate: new Date(),
      } as any,
    });
    console.log(`Updated existing user Id=${user.Id} to be Admin.`);
  } else {
    user = await prisma.pZ_User.create({
      data: {
        PracticeId: practice.Id,
        UserName: username,
        FirstName: "Admin",
        LastName: "User",
        PositionId: position.Id,
        Active: true,
        IsHide: false,
        IsAdmin: true,
        UserPassword: passwordBuffer,
        CreatedBy: "SEED",
        CreatedDate: new Date(),
      } as any,
    });
    console.log(`Created new admin user Id=${user.Id}.`);
  }

  // Ensure PZ_Role "Admin" (PZ_Role has Id as the only unique field, so use find/create)
  let role = await prisma.pZ_Role.findFirst({
    where: { RoleName: "Admin" },
  });

  if (!role) {
    const lastRole = await prisma.pZ_Role.findFirst({
      orderBy: { Id: "desc" },
    });
    const nextId = (lastRole?.Id ?? 0) + 1;

    role = await prisma.pZ_Role.create({
      data: {
        Id: nextId,
        RoleName: "Admin",
      } as any,
    });
  }

  // Ensure one PZ_UserRole row for this user
  const existingUserRole = await prisma.pZ_UserRole.findFirst({
    where: { UserId: user.Id },
  });

  if (existingUserRole) {
    await prisma.pZ_UserRole.update({
      where: { Id: existingUserRole.Id },
      data: {
        RoleId: role.Id,
        ModifiedBy: "SEED",
        ModifiedDate: new Date(),
      } as any,
    });
  } else {
    await prisma.pZ_UserRole.create({
      data: {
        UserId: user.Id,
        RoleId: role.Id,
        CreatedBy: "SEED",
        CreatedDate: new Date(),
      } as any,
    });
  }

  console.log("Admin login ready:");
  console.log(`  Username: ${username}`);
  console.log(`  Password: ${password}`);
}

async function main() {
  await seedAdminUser();
}

main()
  .catch((err) => {
    console.error("Error while running Prisma seed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });


