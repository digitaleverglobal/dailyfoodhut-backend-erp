const validator = require("validator");
const bcrypt = require("bcryptjs");

module.exports = (sequelize, DataTypes) => {
  const Employee = sequelize.define(
    "Employee",
    {
      Id: {
        type: DataTypes.INTEGER(10),
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },
      name: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: {
          notEmpty: true, // Ensure name is not empty
        },
      },
      employee_id: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      joining_date: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      pre_joining_days: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      payable_days: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 30,
      },
      userId: {
        type: DataTypes.INTEGER(10),
        allowNull: true,
      },
      employeeListId: {
        type: DataTypes.INTEGER(10),
        allowNull: true,
      },
      departmentId: {
        type: DataTypes.INTEGER(10),
        allowNull: true,
      },
      designationId: {
        type: DataTypes.INTEGER(10),
        allowNull: true,
      },
      basic_salary: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      incentive: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      festival_bonus: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      // Amount added straight into net_salary, same as festival_bonus.
      bonus: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      // "Additional Pay/ Allowance (If any)" — added into net_salary like bonus.
      additional_pay: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      holiday_payment: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      total_salary: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      // Outstanding advance balance shown when the salary was entered.
      advance: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      // Part of the advance recovered from this salary — this (not `advance`)
      // is deducted from net_salary and posted as the LedgerHistory "Paid" row.
      advance_recovered: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      late: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      early_leave: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      absent: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      half_day_absent: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
      },
      friday_absent: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      unapproval_absent: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      // Days deducted from Basic Salary only (unlike the other absence
      // fields above, which deduct via the configurable per-day fine rates).
      approval_absent: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      // Sick/Exam leave days — each deducts one day of Basic Salary.
      sick_exam_days: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
      },
      // "Misc Deduction (If any)" — flat amount deducted from net_salary.
      misc_deduction: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
        defaultValue: 0,
      },
      // "Sale Amount" on the payroll sheet — entered by hand, display only
      // (does not change net_salary).
      sale_amount: {
        type: DataTypes.DECIMAL(15, 2),
        allowNull: true,
        defaultValue: 0,
      },
      net_salary: {
        type: DataTypes.INTEGER(10),
        allowNull: false,
      },
      note: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      status: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      date: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      remarks: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      bookId: {
        type: DataTypes.INTEGER(10),
        allowNull: true,
      },
      deletedAt: {
        type: DataTypes.DATE,
        allowNull: true, // This will be used for soft delete
      },
    },
    {
      timestamps: true,
      paranoid: true, // Soft delete enabled
      tableName: "Employees",
    },
  );

  return Employee;
};
