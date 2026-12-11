'use strict';

const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const User = require('../models/User');
const Workspace = require('../models/Workspace');
const tenantContext = require('../tenancy/context');

const {
  createOrUpdateLeadFromEnquiry,
  sendEnquiryNotification,
} = require('../services/emailEnquiry.service');

/**
 * Create / Update Lead from Website Enquiry
 *
 * POST /api/v1/email/enquiry
 *
 * Flow:
 * Website Enquiry
 *      ↓
 * Create / Update Lead
 *      ↓
 * Send notification email to company
 */
const createEmailEnquiry = asyncHandler(
  async (req, res) => {
    const ownerId = process.env.DEFAULT_LEAD_OWNER_USER_ID;
    if (!ownerId) throw new ApiError(503, 'Public enquiry workspace is not configured', 'PUBLIC_ENQUIRY_WORKSPACE_NOT_CONFIGURED');
    const owner = await User.findById(ownerId).select('_id isActive workspace').lean();
    if (!owner?.isActive || !owner.workspace) {
      throw new ApiError(503, 'Public enquiry owner must be active and assigned to a workspace', 'PUBLIC_ENQUIRY_OWNER_INVALID');
    }
    if (!(await Workspace.exists({ _id: owner.workspace, status: 'ACTIVE' }))) {
      throw new ApiError(503, 'Public enquiry workspace is inactive or unavailable', 'PUBLIC_ENQUIRY_WORKSPACE_INVALID');
    }
    tenantContext.setSystemWorkspace(owner.workspace);

    const {
      name,
      email,
      phone,
      companyName,
      message,
    } = req.body;

    // --------------------------------------------------
    // CREATE / UPDATE LEAD
    // --------------------------------------------------

    const result =
      await createOrUpdateLeadFromEnquiry({
        name,
        email,
        phone,
        companyName,
        message,
        assignedTo: owner._id,
      });

    // --------------------------------------------------
    // SEND EMAIL NOTIFICATION
    // --------------------------------------------------

    let emailNotification = null;

    try {
      emailNotification =
        await sendEnquiryNotification({
          name,
          email,
          phone,
          companyName,
          message,
          lead: result.lead,
        });
    } catch (error) {
      /**
       * IMPORTANT:
       *
       * Lead creation should not fail just because
       * notification email failed.
       *
       * The Lead has already been created/updated.
       */
      console.error(
        '[EMAIL ENQUIRY] Notification failed:',
        error.message
      );
    }

    // --------------------------------------------------
    // RESPONSE
    // --------------------------------------------------

    return res
      .status(result.created ? 201 : 200)
      .json({
        success: true,

        message: result.created
          ? 'Lead created from website enquiry successfully'
          : 'Existing lead updated from website enquiry successfully',

        data: {
          lead: { _id: result.lead._id },

          created: result.created,

          emailNotificationSent:
            emailNotification &&
            !emailNotification.skipped,
        },
      });
  }
);

module.exports = {
  createEmailEnquiry,
};
