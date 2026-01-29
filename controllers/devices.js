const { getSocketIO } = require("../socketHandler");
const Recharge = require("../models/rechargeModel");
const Tenant = require("../models/tenantModel");

const io = getSocketIO();

const handleDeviceData = async (req, res) => {
  const { meter_number, tenants } = req.body;

  try {
    const new_tenants = [];

    for (const tenant of tenants) {
      const { tenant_id, house_number, units_used } = tenant;

      // Prefer explicit tenant_id from device; fall back to meter_number + house_number
      const resolvedTenantIdRaw =
        tenant_id !== undefined && tenant_id !== null
          ? tenant_id
          : meter_number && house_number !== undefined
          ? `${meter_number}${house_number}`
          : null;

      // Always treat tenant_id as string when querying Mongo
      const resolvedTenantId =
        resolvedTenantIdRaw !== null ? String(resolvedTenantIdRaw) : null;

      if (!resolvedTenantId) {
        console.log("Skipping tenant entry: no tenant_id or house_number provided", tenant);
        continue;
      }

      // Fetch the tenant from the database
      const tenant_db = await Tenant.findOne({ tenant_id: resolvedTenantId });
      if (!tenant_db) {
        // Handle the case where the tenant is not found
        console.log(`Tenant not found (resolvedTenantId): ${resolvedTenantId}`);
        continue;
      }

      // Fetch the recharge information
      const remaining = await Recharge.findOne({ tenant: tenant_db._id });
      if (!remaining) {
        // Handle the case where the remaining units are not found
        console.log(`Remaining units not found for tenant: ${resolvedTenantId}`);
        continue;
      }

      // Calculate the new remaining units
      const used = Number(units_used);
      const new_remaining = Number(remaining.remaining_units) - used;
      const new_used = Number(remaining.used_units) + used;

      // Update the remaining units in the database
      await Recharge.findOneAndUpdate(
        { tenant: tenant_db._id },
        {
          $set: {
            remaining_units: new_remaining.toFixed(2),
            used_units: new_used.toFixed(2),
          },
        },
        { new: true }
      );

      // Add the updated tenant information to the new_tenants array
      new_tenants.push({
        tenant_id: tenant_db.tenant_id,
        remaining_units: new_remaining,
      });

      // Emit to socket room
      const meter_data = {
        remaining: new_remaining.toFixed(2),
        used: new_used.toFixed(2),
      };
      io.to(tenant_db.tenant_id).emit("data", meter_data);
    }

    const all_units = await Recharge.find({ meter_number: meter_number });

    let all_used = 0;
    let all_remaining = 0;

    all_units.forEach((unit) => {
      all_used += Number(unit.used_units);
      all_remaining += Number(unit.remaining_units);
    });

    const all_tenants = {
      used: all_used.toFixed(2),
      remaining: all_remaining.toFixed(2),
    };

    // House owner socket
    io.to(meter_number).emit("all_data", all_tenants);

    // Send the response back with the updated tenant information
    return res.json({
      meter_number,
      tenants: new_tenants,
    });
  } catch (error) {
    // Handle any unexpected errors
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  }
};

module.exports = {
  handleDeviceData,
};
