
var userHelper = {
    loggedIn : function( session ) {
        return session !== null && session.loggedIn === true && session.user ;
    },

    loggedInAsAdmin : function( session ) {
        return userHelper.loggedInAs( session, ["admin"] );
    },
    loggedInAsReviewer : function( session ) {
        return userHelper.loggedInAs( session, ["reviewer"] );
    },
    loggedInAsEditor : function( session ) {
        return userHelper.loggedInAs( session, ["editor"] );
    },

    loggedInAs : function( session, roles ) {
        if ( !userHelper.loggedIn(session) || !session.user.roles ) {
            return false;
        }

        // Every one of the given roles must be among the user's roles.
        return roles.every( function( role ) {
            return session.user.roles.indexOf( role ) !== -1;
        } );
    }
};

module.exports = userHelper;